//go:build linux

package hoststats

import (
	"fmt"
	"os"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

func readCPU() (cpuTimes, error) {
	data, err := os.ReadFile("/proc/stat")
	if err != nil {
		return cpuTimes{}, err
	}
	return parseCPU(string(data))
}
func parseCPU(data string) (cpuTimes, error) {
	var out cpuTimes
	for _, line := range strings.Split(data, "\n") {
		fields := strings.Fields(line)
		if len(fields) == 0 {
			continue
		}
		if fields[0] == "cpu" {
			if len(fields) < 5 {
				return out, fmt.Errorf("missing CPU counters")
			}
			// guest / guest_nice are already included in user / nice.
			for i := 1; i < len(fields) && i <= 8; i++ {
				n, err := strconv.ParseUint(fields[i], 10, 64)
				if err != nil {
					return out, err
				}
				out.total += n
				if i == 4 || i == 5 {
					out.idle += n
				}
			}
		} else if strings.HasPrefix(fields[0], "cpu") {
			out.cores++
		}
	}
	if out.total == 0 {
		return out, fmt.Errorf("empty CPU counters")
	}
	return out, nil
}
func parseKB(data string) map[string]uint64 {
	values := map[string]uint64{}
	for _, line := range strings.Split(data, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		value, err := strconv.ParseUint(fields[1], 10, 64)
		if err != nil {
			continue
		}
		if len(fields) > 2 && fields[2] == "kB" {
			value *= 1024
		}
		values[strings.TrimSuffix(fields[0], ":")] = value
	}
	return values
}
func parseMemory(data string) (*Capacity, *Capacity) {
	values := parseKB(data)
	var memory, swap *Capacity
	total, hasTotal := values["MemTotal"]
	available, hasAvailable := values["MemAvailable"]
	if hasTotal && hasAvailable && total > 0 {
		v := capacity(total, available)
		memory = &v
	}
	total, hasTotal = values["SwapTotal"]
	available, hasAvailable = values["SwapFree"]
	if hasTotal && hasAvailable {
		v := capacity(total, available)
		swap = &v
	}
	return memory, swap
}
func readSystem() Snapshot {
	out := Snapshot{Disks: []Disk{}, Warnings: []string{}}
	out.Hostname, _ = os.Hostname()
	if data, err := os.ReadFile("/proc/meminfo"); err == nil {
		out.Memory, out.Swap = parseMemory(string(data))
	}
	if out.Memory == nil {
		out.Warnings = append(out.Warnings, "系统内存暂不可用")
	}
	if out.Swap == nil {
		out.Warnings = append(out.Warnings, "交换空间暂不可用")
	}
	if data, err := os.ReadFile("/proc/uptime"); err == nil {
		fields := strings.Fields(string(data))
		if len(fields) > 0 {
			if seconds, err := strconv.ParseFloat(fields[0], 64); err == nil {
				out.UptimeSeconds = &seconds
			}
		}
	}
	if out.UptimeSeconds == nil {
		out.Warnings = append(out.Warnings, "系统运行时长暂不可用")
	}
	if data, err := os.ReadFile("/proc/loadavg"); err == nil {
		fields := strings.Fields(string(data))
		if len(fields) >= 3 {
			one, e1 := strconv.ParseFloat(fields[0], 64)
			five, e2 := strconv.ParseFloat(fields[1], 64)
			fifteen, e3 := strconv.ParseFloat(fields[2], 64)
			if e1 == nil && e2 == nil && e3 == nil {
				out.Load = &Load{one, five, fifteen}
			}
		}
	}
	if out.Load == nil {
		out.Warnings = append(out.Warnings, "系统平均负载暂不可用")
	}
	if data, err := os.ReadFile("/proc/self/status"); err == nil {
		if rss, ok := parseKB(string(data))["VmRSS"]; ok {
			out.Process.RSS = &rss
		}
	}
	if out.Process.RSS == nil {
		out.Warnings = append(out.Warnings, "后端进程常驻内存暂不可用")
	}
	data, err := os.ReadFile("/proc/self/mountinfo")
	if err != nil {
		out.Warnings = append(out.Warnings, "本地磁盘列表暂不可用")
		return out
	}
	for _, mount := range parseMounts(string(data)) {
		var stat unix.Statfs_t
		if err := unix.Statfs(mount.path, &stat); err != nil {
			out.Warnings = append(out.Warnings, "无法读取磁盘："+mount.path)
			continue
		}
		if stat.Blocks == 0 || stat.Bsize <= 0 {
			continue
		}
		total, free, available := stat.Blocks*uint64(stat.Bsize), stat.Bfree*uint64(stat.Bsize), stat.Bavail*uint64(stat.Bsize)
		if free > total || available > free {
			out.Warnings = append(out.Warnings, "磁盘容量数据异常："+mount.path)
			continue
		}
		out.Disks = append(out.Disks, Disk{Mount: mount.path, Filesystem: mount.kind, Capacity: Capacity{Total: total, Used: total - free, Available: available, UsedPercent: percent(total-free, total)}})
	}
	if len(out.Disks) == 0 {
		out.Warnings = append(out.Warnings, "暂无可读取的本地磁盘")
	}
	return out
}

type mountPoint struct{ path, kind string }

func parseMounts(data string) []mountPoint {
	var out []mountPoint
	seen := map[string]bool{}
	decode := strings.NewReplacer(`\040`, " ", `\011`, "\t", `\012`, "\n", `\134`, `\`)
	for _, line := range strings.Split(data, "\n") {
		halves := strings.SplitN(line, " - ", 2)
		if len(halves) != 2 {
			continue
		}
		left, right := strings.Fields(halves[0]), strings.Fields(halves[1])
		if len(left) < 6 || len(right) < 2 {
			continue
		}
		switch right[0] {
		case "ext2", "ext3", "ext4", "xfs", "btrfs", "zfs", "f2fs", "fuseblk", "overlay":
		default:
			continue
		}
		// Ignore bind-mounted individual files and duplicate mounts of a volume.
		if left[3] != "/" && left[4] != "/" {
			continue
		}
		key := left[2] + ":" + right[0]
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, mountPoint{decode.Replace(left[4]), right[0]})
	}
	return out
}
