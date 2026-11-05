package execution

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
)

func TestHotLimits(t *testing.T) {
	for _, scope := range []string{"user", "provider", "provider-only"} {
		t.Run(scope, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				limits := func(n int) Limits {
					if scope == "user" {
						return Limits{PerUser: n, PerProvider: 4}
					}
					return Limits{PerUser: 4, PerProvider: n}
				}
				slots := NewSlots(limits(1))
				acquire := func(ctx context.Context) (func(), error) {
					if scope == "provider-only" {
						return slots.AcquireProvider(ctx, "provider")
					}
					return slots.Acquire(ctx, 1, "provider")
				}
				first, err := acquire(context.Background())
				if err != nil {
					t.Fatal(err)
				}
				waiting := make(chan func(), 1)
				go func() { release, _ := acquire(context.Background()); waiting <- release }()
				synctest.Wait()
				select {
				case <-waiting:
					t.Fatal("额度已满仍放行")
				default:
				}
				if err := slots.SetLimits(limits(2)); err != nil {
					t.Fatal(err)
				}
				synctest.Wait()
				var second func()
				select {
				case second = <-waiting:
				default:
					t.Fatal("提高上限未唤醒等待任务")
				}
				if err := slots.SetLimits(limits(1)); err != nil {
					t.Fatal(err)
				}
				go func() { release, _ := acquire(context.Background()); waiting <- release }()
				synctest.Wait()
				select {
				case <-waiting:
					t.Fatal("降低上限丢失了运行计数")
				default:
				}
				first()
				synctest.Wait()
				select {
				case <-waiting:
					t.Fatal("当前计数等于新上限时不应放行")
				default:
				}
				second()
				synctest.Wait()
				select {
				case release := <-waiting:
					release()
				default:
					t.Fatal("额度释放后未继续执行")
				}
				if users, providers := slots.ActiveCounts(); users != 0 || providers != 0 {
					t.Fatal("完成后仍占用额度")
				}
			})
		})
	}
}

func TestInvalidLimitsAndCanceledWaiter(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		slots := NewSlots(Limits{PerUser: 1, PerProvider: 1})
		before, changed := slots.Snapshot()
		for _, limits := range []Limits{{0, 1}, {1, 0}, {65, 1}, {1, 65}, {-1, 1}} {
			if err := slots.SetLimits(limits); err == nil {
				t.Fatal("接受了无效上限", limits)
			}
		}
		if err := slots.SetLimits(before); err != nil {
			t.Fatal(err)
		}
		after, _ := slots.Snapshot()
		if before != after {
			t.Fatal("拒绝修改时改变了上限")
		}
		select {
		case <-changed:
			t.Fatal("未修改配置却发出更新通知")
		default:
		}
		release, _ := slots.Acquire(context.Background(), 1, "p")
		ctx, cancel := context.WithCancel(context.Background())
		result := make(chan error, 1)
		go func() { _, err := slots.Acquire(ctx, 1, "p"); result <- err }()
		synctest.Wait()
		cancel()
		synctest.Wait()
		if err := <-result; !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
		release()
		if users, providers := slots.ActiveCounts(); users != 0 || providers != 0 {
			t.Fatal("取消后仍占用额度")
		}
	})
}
