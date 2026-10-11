//go:build linux

package hoststats

import (
	"context"
	"testing"
	"time"
)

func TestCPUCountersExcludeGuestAndHandleReset(t *testing.T) {
	counters, err := parseCPU("cpu  10 5 10 60 5 3 2 5 20 30\ncpu0 0\ncpu1 0\nintr 7\n")
	if err != nil || counters.total != 100 || counters.idle != 65 || counters.cores != 2 {
		t.Fatalf("wrong counters: %+v %v", counters, err)
	}
	value := cpuUsage(cpuTimes{total: 100, idle: 65}, cpuTimes{total: 200, idle: 125})
	if value == nil || *value != 40 {
		t.Fatalf("unexpected delta usage: %v", value)
	}
	for _, next := range []cpuTimes{{total: 90, idle: 50}, {total: 100, idle: 65}, {total: 105, idle: 80}} {
		if cpuUsage(counters, next) != nil {
			t.Fatal("reset/invalid counters should not report usage")
		}
	}
	if _, err := parseCPU("cpu garbage"); err == nil {
		t.Fatal("invalid CPU counters accepted")
	}
}
func TestMemoryUsesAvailableAndReportsDisabledSwap(t *testing.T) {
	memory, swap := parseMemory("MemTotal: 8000 kB\nMemFree: 1000 kB\nMemAvailable: 3000 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n")
	if memory == nil || memory.Used != 5000*1024 || memory.Available != 3000*1024 || memory.UsedPercent != 62.5 {
		t.Fatalf("wrong memory %+v", memory)
	}
	if swap == nil || swap.Total != 0 || swap.Used != 0 {
		t.Fatalf("disabled swap %+v", swap)
	}
	missing, _ := parseMemory("MemTotal: 8000 kB\n")
	if missing != nil {
		t.Fatal("missing available memory shown as zero")
	}
}
func TestLocalMountsIgnoreVirtualNetworkAndDuplicateVolumes(t *testing.T) {
	mounts := parseMounts("1 0 8:1 / / rw - ext4 /dev/sda1 rw\n2 1 8:1 / /alias rw - ext4 /dev/sda1 rw\n3 1 0:1 / /proc rw - proc proc rw\n4 1 0:2 / /net rw - nfs host:/share rw\n5 1 8:2 / /data\\040disk rw - xfs /dev/sdb rw\n6 1 8:2 /file /etc/hosts rw - xfs /dev/sdb rw\n")
	if len(mounts) != 2 || mounts[0].path != "/" || mounts[1].path != "/data disk" {
		t.Fatalf("wrong mounts %+v", mounts)
	}
}
func TestCollectorSnapshotCacheAndCancellation(t *testing.T) {
	collector := New()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := collector.Sample(ctx); err != context.Canceled {
		t.Fatalf("cancelled request: %v", err)
	}
	snapshot, err := collector.Sample(context.Background())
	if err != nil || snapshot.CPU.Cores < 1 || snapshot.Process.Goroutines < 1 || snapshot.CollectedAt.IsZero() {
		t.Fatalf("missing metrics %+v %v", snapshot, err)
	}
	if snapshot.CPU.UsagePercent != nil && (*snapshot.CPU.UsagePercent < 0 || *snapshot.CPU.UsagePercent > 100) {
		t.Fatal("CPU outside range")
	}
	cached, err := collector.Sample(context.Background())
	if err != nil || !cached.CollectedAt.Equal(snapshot.CollectedAt) {
		t.Fatal("cache should share sample")
	}
	collector.gate <- struct{}{}
	waiting, stop := context.WithTimeout(context.Background(), time.Millisecond)
	defer stop()
	if _, err := collector.Sample(waiting); err != context.DeadlineExceeded {
		t.Fatalf("gate ignored cancellation: %v", err)
	}
	<-collector.gate
}
