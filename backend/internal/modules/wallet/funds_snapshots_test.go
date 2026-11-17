package wallet

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

type snapshotReadRepository struct {
	repository
	reads int
}

func (r *snapshotReadRepository) read(ctx context.Context, id int64) (account, error) {
	r.reads++
	return r.repository.read(ctx, id)
}

func TestFundsSnapshotsReadsOnceAndNeverWritesOrExposesOtherUsers(t *testing.T) {
	m, ctx := fundedWallet(t, 1000)
	if err := m.ReserveFunds(ctx, 1, "known", "reserve-known", "quote", "模型调用", 300, 500); err != nil {
		t.Fatal(err)
	}
	if err := m.DebitFunds(ctx, 1, "known", "debit-known", "result", "模型调用", 200, 500); err != nil {
		t.Fatal(err)
	}
	if err := m.ReserveFunds(ctx, 2, "foreign", "reserve-foreign", "quote", "免费模型", 0, 0); err != nil {
		t.Fatal(err)
	}
	before, err := m.svc.repo.read(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(before)
	counter := &snapshotReadRepository{repository: m.svc.repo}
	m.svc.repo = counter
	states, err := m.FundsSnapshots(ctx, 1, []string{"known", "known", "foreign", "missing"})
	if err != nil || counter.reads != 1 || len(states) != 1 || states["known"].DebitedMicros != 200 || states["known"].State != "settled" {
		t.Fatalf("snapshot=%+v reads=%d err=%v", states, counter.reads, err)
	}
	states["known"] = FundsDTO{}
	after, _ := counter.repository.read(ctx, 1)
	current, _ := json.Marshal(after)
	if string(raw) != string(current) {
		t.Fatal("snapshot changed raw wallet state")
	}
	for _, ids := range [][]string{{""}, {" bad"}, {"control\n"}, make([]string, 501)} {
		if _, err := m.FundsSnapshots(ctx, 1, ids); !errors.Is(err, ErrFundsAmount) || counter.reads != 1 {
			t.Fatalf("invalid ids reached storage: %v reads=%d", err, counter.reads)
		}
	}
	if _, err := m.FundsSnapshots(ctx, 0, []string{"known"}); !errors.Is(err, ErrFundsAmount) || counter.reads != 1 {
		t.Fatalf("invalid owner reached storage: %v", err)
	}
	if empty, err := m.FundsSnapshots(ctx, 1, nil); err != nil || len(empty) != 0 || counter.reads != 1 {
		t.Fatalf("empty batch queried storage: %v", err)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := m.FundsSnapshots(cancelled, 1, []string{"known"}); !errors.Is(err, context.Canceled) || counter.reads != 1 {
		t.Fatalf("cancelled snapshot reached storage: %v", err)
	}
}
