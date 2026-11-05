package execution

import (
	"context"
	"errors"
	"slices"
	"testing"
	"testing/synctest"
	"time"
)

func TestQueueFIFOCountsCancellationAndIdempotentRelease(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := NewSlots(Limits{PerUser: 1, PerProvider: 1})
		hold, _ := s.Acquire(context.Background(), 1, "p")
		states := make([]*QueueStatus, 3)
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		ready := make(chan int, 3)
		releases := make([]func(), 3)
		for i := range states {
			c := context.Background()
			if i == 1 {
				c = ctx
			}
			c = WithQueueObserver(c, func(q *QueueStatus) { states[i] = q })
			go func() {
				release, err := s.Acquire(c, 1, "p")
				if err != nil {
					if !errors.Is(err, context.Canceled) {
						t.Error(err)
					}
					return
				}
				releases[i] = release
				ready <- i
			}()
			synctest.Wait()
		}
		for i, q := range states {
			if q == nil || *q != (QueueStatus{i + 1, 3}) {
				t.Fatalf("bad initial rank %d: %+v", i, q)
			}
		}
		cancel()
		synctest.Wait()
		if states[1] != nil || *states[0] != (QueueStatus{1, 2}) || *states[2] != (QueueStatus{2, 2}) {
			t.Fatal("canceled entry remains in queue", states)
		}
		hold()
		hold()
		synctest.Wait()
		if got := <-ready; got != 0 {
			t.Fatal("FIFO violated", got)
		}
		if states[0] != nil || *states[2] != (QueueStatus{1, 1}) {
			t.Fatal("rank did not advance")
		}
		releases[0]()
		synctest.Wait()
		if got := <-ready; got != 2 {
			t.Fatal(got)
		}
		releases[2]()
		releases[2]()
		synctest.Wait()
		if s.active != 0 || len(s.waiting) != 0 || len(s.users) != 0 || len(s.providers) != 0 {
			t.Fatal("leaked queue/slots")
		}
	})
}

func TestQueueBlockedChannelDoesNotBlockUnrelatedOrNestedWork(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := NewSlots(Limits{PerUser: 4, PerProvider: 1})
		s.EnableResourceLimits(func() Resources { return Resources{CPUs: 1, TotalMemory: 4 << 30, AvailableMemory: 3 << 30} })
		channel, _ := s.AcquireProvider(context.Background(), "busy")
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go func() {
			release, err := s.Acquire(ctx, 1, "busy")
			if err == nil {
				release()
			}
		}()
		synctest.Wait()
		other, err := s.Acquire(context.Background(), 2, "other")
		if err != nil {
			t.Fatal(err)
		}
		other()
		// Global capacity is full, but the running task must still acquire its
		// channel. Counting nested acquisitions as new jobs would deadlock.
		a, _ := s.Acquire(context.Background(), 3, "")
		b, _ := s.Acquire(context.Background(), 4, "")
		nested, err := s.AcquireProvider(context.Background(), "nested")
		if err != nil {
			t.Fatal(err)
		}
		nested()
		a()
		b()
		cancel()
		channel()
		synctest.Wait()
		if s.active != 0 || len(s.waiting) != 0 {
			t.Fatal("leaked capacity")
		}
	})
}

func TestResourceQueueRecoversWithoutAnotherSubmission(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := NewSlots(Limits{PerUser: 8, PerProvider: 8})
		r := Resources{CPUs: 2, TotalMemory: 4 << 30, AvailableMemory: 200 << 20}
		s.EnableResourceLimits(func() Resources { return r })
		ready := make(chan func(), 1)
		go func() { release, _ := s.Acquire(context.Background(), 1, ""); ready <- release }()
		synctest.Wait()
		if len(ready) != 0 || s.ServerLimit() != 0 {
			t.Fatal("memory pressure did not queue")
		}
		r.AvailableMemory = 3 << 30
		time.Sleep(3 * time.Second)
		synctest.Wait()
		select {
		case release := <-ready:
			release()
		default:
			t.Fatal("resource recovery did not wake queue")
		}
	})
}

func TestResourceBudget(t *testing.T) {
	cases := []struct {
		r            Resources
		active, want int
	}{
		{Resources{CPUs: 2, TotalMemory: 4 << 30, AvailableMemory: 3 << 30}, 0, 4},
		{Resources{CPUs: 2, TotalMemory: 4 << 30, AvailableMemory: 3 << 30, Load: 5}, 0, 2},
		{Resources{CPUs: 32, TotalMemory: 2 << 30, AvailableMemory: 2 << 30}, 0, 2},
		{Resources{CPUs: 8}, 0, 2},
		{Resources{CPUs: 1, TotalMemory: 1 << 30, AvailableMemory: 512 << 20}, 0, 1},
		{Resources{CPUs: 2, TotalMemory: 4 << 30, AvailableMemory: 200 << 20}, 2, 2},
	}
	for _, c := range cases {
		if got := resourceLimit(c.r, c.active); got != c.want {
			t.Fatalf("%+v active=%d got=%d want=%d", c.r, c.active, got, c.want)
		}
	}
}

func TestProcessMemoryCgroupAncestors(t *testing.T) {
	files := memoryCgroupFiles("0::/system.slice/app.service\n5:cpu:/not-memory\n")
	for _, dir := range []string{"/sys/fs/cgroup", "/sys/fs/cgroup/system.slice", "/sys/fs/cgroup/system.slice/app.service"} {
		if !slices.Contains(files, [2]string{dir + "/memory.max", dir + "/memory.current"}) {
			t.Fatal("missed memory ceiling", dir, files)
		}
	}
	if files := memoryCgroupFiles("5:cpu,memory:/jobs/task"); !slices.Contains(files, [2]string{"/sys/fs/cgroup/memory/jobs/task/memory.limit_in_bytes", "/sys/fs/cgroup/memory/jobs/task/memory.usage_in_bytes"}) {
		t.Fatal(files)
	}
}
