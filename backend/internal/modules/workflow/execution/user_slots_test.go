package execution

import (
	"context"
	"testing"
	"testing/synctest"
)

func TestUserOverrideHotLimitsAndProviderCap(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		slots := NewSlots(Limits{PerUser: 1, PerProvider: 2})
		check := func(err error) {
			t.Helper()
			if err != nil {
				t.Fatal(err)
			}
		}
		take := func(user int64, provider string) func() {
			t.Helper()
			release, err := slots.Acquire(context.Background(), user, provider)
			check(err)
			return release
		}
		first := take(1, "p")
		waiting := make(chan func(), 1)
		go func() { waiting <- take(1, "p") }()
		synctest.Wait()
		select {
		case <-waiting:
			t.Fatal("default user cap ignored")
		default:
		}
		check(slots.SetUserLimit(1, 3))
		synctest.Wait()
		var second func()
		select {
		case second = <-waiting:
		default:
			t.Fatal("override increase did not wake waiter")
		}
		go func() { waiting <- take(2, "p") }()
		synctest.Wait()
		select {
		case <-waiting:
			t.Fatal("provider cap ignored across users")
		default:
		}
		check(slots.SetLimits(Limits{PerUser: 2, PerProvider: 2}))
		a, _ := slots.UserSnapshot(1)
		b, _ := slots.UserSnapshot(2)
		if a.PerUser != 3 || b.PerUser != 2 {
			t.Fatal("default replaced override", a, b)
		}
		check(slots.SetUserLimit(1, 1))
		first()
		synctest.Wait()
		third := <-waiting
		third()
		go func() { waiting <- take(1, "p") }()
		synctest.Wait()
		select {
		case <-waiting:
			t.Fatal("lowering forgot active count")
		default:
		}
		check(slots.SetUserLimit(1, 0))
		synctest.Wait()
		select {
		case release := <-waiting:
			release()
		default:
			t.Fatal("reset did not use latest default")
		}
		second()
		if u, p := slots.ActiveCounts(); u != 0 || p != 0 {
			t.Fatal("slots leaked", u, p)
		}
	})
}
