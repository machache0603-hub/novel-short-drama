package wallet

import (
	"backend/internal/pkg/meter"
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestRefundExactlyOnceAndLateSettlement(t *testing.T) {
	m, ctx := fixture(t)
	if _, err := m.svc.adjust(ctx, 1, AdjustReq{"1", "充值", "refund_12345678901"}); err != nil {
		t.Fatal(err)
	}
	if err := m.Begin(ctx, 1, "image1", "图片"); err != nil {
		t.Fatal(err)
	}
	input := 123
	receipt := meter.Usage{TaskID: "upstream1", Status: "succeeded", ActualCost: "1.2345671", Settled: true, InputTokens: &input, PricingMode: "per_token", InputPrice: "2"}
	if err := m.Observe(ctx, 1, "image1", receipt); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	for i := 0; i < 24; i++ {
		wg.Go(func() {
			u, err := m.Refund(ctx, 1, "image1")
			if err != nil || u.Status != "refunded" || u.RefundedCost != "1.234568" || u.ActualCost != "0.000000" || !u.Settled {
				t.Errorf("退款结果不符: %+v, %v", u, err)
			}
			if err := m.Observe(ctx, 1, "image1", receipt); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	a, err := m.svc.get(ctx, 1)
	if err != nil || a.Balance != "1.000000" || a.Available != a.Balance || len(a.Entries) != 3 {
		t.Fatalf("重复退款或未释放余额: %+v, %v", a, err)
	}
	if a.Entries[0].ID != "refund_image1" || a.Entries[0].Amount != "1.234568" || a.Entries[1].Amount != "-1.234568" {
		t.Fatal("扣款与退款流水不匹配", a.Entries)
	}
	if a.Charges[0].Usage.TaskID != "upstream1" || *a.Charges[0].Usage.InputTokens != input || a.Charges[0].Usage.InputPrice != "2" {
		t.Fatal("退款丢失计价依据", a.Charges)
	}
	reloaded, err := New(filepath.Dir(m.svc.repo.(*store).path), nil, func(context.Context, int64) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	if _, err = reloaded.Refund(ctx, 1, "image1"); err != nil {
		t.Fatal(err)
	}
	if err = reloaded.Finish(ctx, 1, "image1"); err != nil {
		t.Fatal(err)
	}
	a, _ = reloaded.svc.get(ctx, 1)
	if a.Balance != "1.000000" || len(a.Entries) != 3 || a.Charges[0].Usage.Status != "refunded" {
		t.Fatal("重启后重复退款", a)
	}
	if _, err = reloaded.Refund(ctx, 2, "image1"); err == nil {
		t.Fatal("允许跨用户退款")
	}
	// 已退款记录不能由迟到的人工结算再次扣款。
	mux := http.NewServeMux()
	reloaded.RegisterRoutes(mux)
	r := httptest.NewRequest("POST", "/api/admin/users/1/wallet/charges/image1", strings.NewReader(`{"amount":"1.234568","reason":"补录"}`)).WithContext(ctx)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	if w.Code != http.StatusConflict {
		t.Fatalf("退款后仍能人工扣款: %d %s", w.Code, w.Body.String())
	}
}

func TestRefundReleasesReservationsWithoutCreditingEstimate(t *testing.T) {
	for _, estimate := range []string{"", "0.5", "20"} {
		t.Run("预估"+estimate, func(t *testing.T) {
			m, ctx := fixture(t)
			_, _ = m.svc.adjust(ctx, 1, AdjustReq{"2", "充值", "reserve_1234567890"})
			if err := m.Begin(ctx, 1, "failed", "视频"); err != nil {
				t.Fatal(err)
			}
			if err := m.Observe(ctx, 1, "failed", meter.Usage{Status: "running", EstimatedCost: estimate}); err != nil {
				t.Fatal(err)
			}
			u, err := m.Refund(ctx, 1, "failed")
			if err != nil || !u.Settled || u.Status != "not_billed" || u.ActualCost != "0.000000" || u.RefundedCost != "" {
				t.Fatal(u, err)
			}
			if err := m.Observe(ctx, 1, "failed", meter.Usage{Status: "succeeded", Settled: true, ActualCost: "5"}); err != nil {
				t.Fatal(err)
			}
			a, _ := m.svc.get(ctx, 1)
			if a.Balance != "2.000000" || a.Available != a.Balance || len(a.Entries) != 1 {
				t.Fatal("按预估退款或迟到回执重复扣费", a)
			}
			if err := m.Begin(ctx, 1, "retry", "重试"); err != nil {
				t.Fatal("失败后无法再次生成", err)
			}
		})
	}
}

func TestRefundDoesNotChangeOtherGenerations(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"10", "充值", "mixed_123456789012"})
	for _, id := range []string{"success", "failure"} {
		if err := m.Begin(ctx, 1, id, id); err != nil {
			t.Fatal(err)
		}
		if err := m.Observe(ctx, 1, id, meter.Usage{Status: "succeeded", ActualCost: "2", Settled: true}); err != nil {
			t.Fatal(err)
		}
	}
	if err := m.Finish(ctx, 1, "success"); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Refund(ctx, 1, "failure"); err != nil {
		t.Fatal(err)
	}
	a, _ := m.svc.get(ctx, 1)
	if a.Balance != "8.000000" || a.Available != a.Balance || len(a.Entries) != 4 {
		t.Fatal("误退成功任务的费用", a)
	}
}

func TestFailedRefundWriteIsAtomicAndRetryable(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"2", "充值", "atomic_12345678901"})
	_ = m.Begin(ctx, 1, "job", "图片")
	_ = m.Observe(ctx, 1, "job", meter.Usage{Settled: true, ActualCost: "1", Status: "succeeded"})
	s := m.svc.repo.(*store)
	path := s.path
	s.path = filepath.Join(path, "invalid")
	if _, err := m.Refund(ctx, 1, "job"); err == nil {
		t.Fatal("预期退款写入失败")
	}
	a, _ := m.svc.get(ctx, 1)
	if a.Balance != "1.000000" || len(a.Entries) != 2 || a.Charges[0].Usage.Status != "succeeded" {
		t.Fatal("写入失败却修改内存余额", a)
	}
	s.path = path
	if _, err := m.Refund(ctx, 1, "job"); err != nil {
		t.Fatal(err)
	}
	a, _ = m.svc.get(ctx, 1)
	if a.Balance != "2.000000" || len(a.Entries) != 3 {
		t.Fatal(a)
	}
}

func TestRestartRefundsOnlyInterruptedGenerations(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"10", "充值", "restart_1234567890"})
	for _, tc := range []struct {
		id                string
		settled, finished bool
	}{{"paid_interrupted", true, false}, {"success", true, true}, {"missing_fee", false, true}, {"pending_interrupted", false, false}} {
		if err := m.Begin(ctx, 1, tc.id, tc.id); err != nil {
			t.Fatal(err)
		}
		u := meter.Usage{Status: "running", EstimatedCost: "1"}
		if tc.settled {
			u.Status, u.ActualCost, u.Settled = "succeeded", "2", true
		}
		if err := m.Observe(ctx, 1, tc.id, u); err != nil {
			t.Fatal(err)
		}
		if tc.finished {
			if err := m.Finish(ctx, 1, tc.id); err != nil {
				t.Fatal(err)
			}
		}
	}
	for i := 0; i < 2; i++ {
		var err error
		m, err = New(filepath.Dir(m.svc.repo.(*store).path), nil, func(context.Context, int64) error { return nil })
		if err != nil {
			t.Fatal(err)
		}
		a, _ := m.svc.get(ctx, 1)
		if a.Balance != "8.000000" || a.Available != "7.000000" || len(a.Entries) != 4 {
			t.Fatal("重启退款范围或金额不符", a)
		}
		for _, c := range a.Charges {
			want := map[string]string{"paid_interrupted": "refunded", "success": "succeeded", "missing_fee": "待核对", "pending_interrupted": "not_billed"}[c.ID]
			if c.Usage.Status != want {
				t.Fatalf("%s: %+v", c.ID, c.Usage)
			}
		}
	}
}

func TestRestartKeepsChargeForResumableImageDownload(t *testing.T) {
	m, ctx := fixture(t)
	_, _ = m.svc.adjust(ctx, 1, AdjustReq{"10", "充值", "resume_image_123456789"})
	for _, id := range []string{"image_download", "image_failed"} {
		if err := m.Begin(ctx, 1, id, id); err != nil {
			t.Fatal(err)
		}
		if err := m.Observe(ctx, 1, id, meter.Usage{Status: "succeeded", ActualCost: "1", Settled: true}); err != nil {
			t.Fatal(err)
		}
	}
	root := filepath.Dir(m.svc.repo.(*store).path)
	restarted, err := New(root, nil, func(context.Context, int64) error { return nil }, func(userID int64, id string) bool { return userID == 1 && id == "image_download" })
	if err != nil {
		t.Fatal(err)
	}
	a, err := restarted.svc.repo.read(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	if a.Balance != 9000000 || a.Charges["image_download"].Refunded || !a.Charges["image_failed"].Refunded {
		t.Fatal("download was refunded on restart", a.Balance)
	}
	if err = restarted.Finish(ctx, 1, "image_download"); err != nil {
		t.Fatal(err)
	}
	if err = restarted.Observe(ctx, 1, "image_download", meter.Usage{Status: "succeeded", ActualCost: "1", Settled: true}); err != nil {
		t.Fatal(err)
	}
	a, _ = restarted.svc.repo.read(ctx, 1)
	if a.Balance != 9000000 {
		t.Fatal("download charged twice")
	}
}
