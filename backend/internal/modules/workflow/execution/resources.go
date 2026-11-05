package execution

import (
	"os"
	"path"
	"runtime"
	"strconv"
	"strings"
)

type Resources struct {
	CPUs            int
	TotalMemory     uint64
	AvailableMemory uint64
	Load            float64
}

const mib = uint64(1 << 20)

// Most generation time is remote I/O, but reference preparation/downloads keep
// large buffers. Budget 512 MiB per task, reserve 768 MiB for the rest of the app.
func resourceLimit(r Resources, active int) int {
	limit := min(32, max(1, r.CPUs)*2)
	if r.TotalMemory == 0 {
		return min(limit, 2)
	}
	budget, reserve, availableReserve := 512*mib, 768*mib, 512*mib
	if r.TotalMemory < 1536*mib {
		budget = max(64*mib, r.TotalMemory/4)
		reserve, availableReserve = budget, budget
	}
	if r.TotalMemory > reserve {
		limit = min(limit, max(1, int((r.TotalMemory-reserve)/budget)))
	} else {
		limit = 1
	}
	if r.Load > float64(max(1, r.CPUs))*1.5 {
		limit = max(1, limit/2)
	}
	spare := 0
	if r.AvailableMemory > availableReserve {
		spare = int((r.AvailableMemory - availableReserve) / budget)
	}
	return min(limit, active+spare)
}

// Linux proc/cgroup telemetry is read locally; no network or user content.
// GOMAXPROCS already accounts for CPU quotas on supported Go runtimes.
func HostResources() Resources {
	r := Resources{CPUs: min(runtime.NumCPU(), runtime.GOMAXPROCS(0))}
	if data, err := os.ReadFile("/proc/meminfo"); err == nil {
		for _, line := range strings.Split(string(data), "\n") {
			fields := strings.Fields(line)
			if len(fields) < 2 {
				continue
			}
			value, _ := strconv.ParseUint(fields[1], 10, 64)
			switch fields[0] {
			case "MemTotal:":
				r.TotalMemory = value * 1024
			case "MemAvailable:":
				r.AvailableMemory = value * 1024
			}
		}
	}
	if data, err := os.ReadFile("/proc/loadavg"); err == nil {
		if fields := strings.Fields(string(data)); len(fields) > 0 {
			r.Load, _ = strconv.ParseFloat(fields[0], 64)
		}
	}
	cgroups, _ := os.ReadFile("/proc/self/cgroup")
	for _, pair := range memoryCgroupFiles(string(cgroups)) {
		limit, ok := readResourceUint(pair[0])
		if !ok || limit == 0 || r.TotalMemory > 0 && limit >= r.TotalMemory {
			continue
		}
		used, ok := readResourceUint(pair[1])
		if !ok {
			continue
		}
		available := uint64(0)
		if used < limit {
			available = limit - used
		}
		if r.TotalMemory == 0 {
			r.AvailableMemory = available
		} else {
			r.AvailableMemory = min(r.AvailableMemory, available)
		}
		r.TotalMemory = limit
	}
	return r
}

// Respect the process's systemd/container cgroup and all parent ceilings, not
// just the host root. A container namespace may also expose its limit at root.
func memoryCgroupFiles(data string) [][2]string {
	pairs := [][2]string{{"/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory.current"}, {"/sys/fs/cgroup/memory/memory.limit_in_bytes", "/sys/fs/cgroup/memory/memory.usage_in_bytes"}}
	for _, line := range strings.Split(data, "\n") {
		parts := strings.SplitN(line, ":", 3)
		if len(parts) != 3 {
			continue
		}
		base, limit, used := "/sys/fs/cgroup", "memory.max", "memory.current"
		if parts[1] != "" {
			if !strings.Contains(","+parts[1]+",", ",memory,") {
				continue
			}
			base += "/memory"
			limit = "memory.limit_in_bytes"
			used = "memory.usage_in_bytes"
		}
		for dir := path.Clean("/" + parts[2]); dir != "/"; dir = path.Dir(dir) {
			pairs = append(pairs, [2]string{path.Join(base, dir, limit), path.Join(base, dir, used)})
		}
	}
	return pairs
}
func readResourceUint(path string) (uint64, bool) {
	data, err := os.ReadFile(path)
	if err != nil {
		return 0, false
	}
	value, err := strconv.ParseUint(strings.TrimSpace(string(data)), 10, 64)
	return value, err == nil
}
