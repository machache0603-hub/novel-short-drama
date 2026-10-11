// Package hoststats reads OS-visible resource usage without shell commands.
package hoststats

import (
	"context"
	"runtime"
	"time"
)

type Capacity struct {
	Total       uint64  `json:"total"`
	Used        uint64  `json:"used"`
	Available   uint64  `json:"available"`
	UsedPercent float64 `json:"usedPercent"`
}
type CPU struct {
	Cores         int      `json:"cores"`
	UsagePercent  *float64 `json:"usagePercent"`
	SampleSeconds float64  `json:"sampleSeconds"`
}
type Load struct {
	One     float64 `json:"one"`
	Five    float64 `json:"five"`
	Fifteen float64 `json:"fifteen"`
}
type Disk struct {
	Mount      string `json:"mount"`
	Filesystem string `json:"filesystem"`
	Capacity
}
type Process struct {
	UptimeSeconds float64 `json:"uptimeSeconds"`
	RSS           *uint64 `json:"rss"`
	HeapAllocated uint64  `json:"heapAllocated"`
	HeapReserved  uint64  `json:"heapReserved"`
	Goroutines    int     `json:"goroutines"`
	GCCount       uint32  `json:"gcCount"`
}
type Snapshot struct {
	CollectedAt   time.Time `json:"collectedAt"`
	OS            string    `json:"os"`
	Architecture  string    `json:"architecture"`
	Hostname      string    `json:"hostname"`
	UptimeSeconds *float64  `json:"uptimeSeconds"`
	CPU           CPU       `json:"cpu"`
	Load          *Load     `json:"load"`
	Memory        *Capacity `json:"memory"`
	Swap          *Capacity `json:"swap"`
	Disks         []Disk    `json:"disks"`
	Process       Process   `json:"process"`
	Warnings      []string  `json:"warnings"`
}
type cpuTimes struct {
	total, idle uint64
	cores       int
}
type Collector struct {
	gate     chan struct{}
	started  time.Time
	cached   *Snapshot
	sample   cpuTimes
	sampleAt time.Time
}

func New() *Collector { return &Collector{gate: make(chan struct{}, 1), started: time.Now()} }

// Sample is shared across admins. CPU uses counter deltas; the first request
// samples twice. Cached requests do not start another sampler or goroutine.
func (c *Collector) Sample(ctx context.Context) (Snapshot, error) {
	select {
	case c.gate <- struct{}{}:
		defer func() { <-c.gate }()
	case <-ctx.Done():
		return Snapshot{}, ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	if c.cached != nil && time.Since(c.cached.CollectedAt) < 2*time.Second {
		return *c.cached, nil
	}
	current, err := readCPU()
	var usage *float64
	var seconds float64
	if err == nil {
		if c.sampleAt.IsZero() {
			c.sample, c.sampleAt = current, time.Now()
			timer := time.NewTimer(200 * time.Millisecond)
			defer timer.Stop()
			select {
			case <-ctx.Done():
				return Snapshot{}, ctx.Err()
			case <-timer.C:
			}
			current, err = readCPU()
		}
		if err == nil {
			now := time.Now()
			seconds = now.Sub(c.sampleAt).Seconds()
			usage = cpuUsage(c.sample, current)
			c.sample, c.sampleAt = current, now
		}
	}
	snap := readSystem()
	snap.CollectedAt = time.Now()
	snap.OS, snap.Architecture = runtime.GOOS, runtime.GOARCH
	snap.CPU = CPU{Cores: current.cores, UsagePercent: usage, SampleSeconds: seconds}
	if snap.CPU.Cores == 0 {
		snap.CPU.Cores = runtime.NumCPU()
	}
	if usage == nil {
		snap.Warnings = append(snap.Warnings, "CPU 使用率暂不可用")
	}
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	snap.Process.UptimeSeconds = time.Since(c.started).Seconds()
	snap.Process.HeapAllocated = mem.HeapAlloc
	snap.Process.HeapReserved = mem.HeapSys
	snap.Process.Goroutines = runtime.NumGoroutine()
	snap.Process.GCCount = mem.NumGC
	c.cached = &snap
	return snap, nil
}
func capacity(total, available uint64) Capacity {
	if available > total {
		available = total
	}
	used := total - available
	return Capacity{Total: total, Used: used, Available: available, UsedPercent: percent(used, total)}
}
func percent(value, total uint64) float64 {
	if total == 0 {
		return 0
	}
	return float64(value) / float64(total) * 100
}
func cpuUsage(before, after cpuTimes) *float64 {
	if after.total <= before.total || after.idle < before.idle {
		return nil
	}
	delta, idle := after.total-before.total, after.idle-before.idle
	if idle > delta {
		return nil
	}
	value := percent(delta-idle, delta)
	return &value
}
