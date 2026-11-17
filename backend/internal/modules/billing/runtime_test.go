package billing

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"

	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
)

type runtimeTestInventory struct{}

func (runtimeTestInventory) BillingOfferings(context.Context) ([]rating.Offering, error) {
	return nil, nil
}

type runtimeTestFund struct {
	reserved, debited, refunded, authorized int64
	state                                   string
}

type runtimeTestMoney struct {
	mu        sync.Mutex
	balance   int64
	funds     map[string]runtimeTestFund
	actions   map[string]string
	failDebit bool
}

func (m *runtimeTestMoney) available() int64 {
	amount := m.balance
	for _, fund := range m.funds {
		amount -= fund.reserved
	}
	return amount
}

func (m *runtimeTestMoney) action(kind string, uid int64, business, key, fingerprint, label string, amount, authorized int64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	content := fmt.Sprintf("%s:%d:%s:%s:%s:%d:%d", kind, uid, business, fingerprint, label, amount, authorized)
	if old, exists := m.actions[key]; exists {
		if old != content {
			return ErrConflict
		}
		return nil
	}
	if amount < 0 || authorized < amount {
		return ErrInvalid
	}
	fund, exists := m.funds[business]
	if kind == "reserve" {
		if exists {
			return ErrConflict
		}
		fund = runtimeTestFund{authorized: authorized, state: "reserved"}
	} else if !exists || fund.authorized != authorized {
		return ErrConflict
	}
	switch kind {
	case "reserve", "adjust":
		if fund.state != "reserved" || amount > 0 && m.available()+fund.reserved < amount {
			return ErrReview
		}
		fund.reserved = amount
	case "debit":
		if m.failDebit || fund.state != "reserved" || amount > 0 && m.available()+fund.reserved < amount {
			return ErrReview
		}
		fund.reserved, fund.debited, fund.state = 0, amount, "settled"
		m.balance -= amount
	case "release":
		if fund.state != "reserved" || amount != 0 {
			return ErrConflict
		}
		fund.reserved, fund.state = 0, "released"
	case "refund":
		if amount > fund.debited-fund.refunded {
			return ErrConflict
		}
		fund.refunded += amount
		m.balance += amount
		fund.state = "partially_refunded"
		if fund.refunded == fund.debited {
			fund.state = "refunded"
		}
	}
	m.funds[business], m.actions[key] = fund, content
	return nil
}

func (m *runtimeTestMoney) ReserveFunds(_ context.Context, uid int64, business, key, fingerprint, label string, amount, authorized int64) error {
	return m.action("reserve", uid, business, key, fingerprint, label, amount, authorized)
}
func (m *runtimeTestMoney) AdjustFunds(_ context.Context, uid int64, business, key, fingerprint, label string, amount, authorized int64) error {
	return m.action("adjust", uid, business, key, fingerprint, label, amount, authorized)
}
func (m *runtimeTestMoney) DebitFunds(_ context.Context, uid int64, business, key, fingerprint, label string, amount, authorized int64) error {
	return m.action("debit", uid, business, key, fingerprint, label, amount, authorized)
}
func (m *runtimeTestMoney) ReleaseFunds(_ context.Context, uid int64, business, key, fingerprint, label string, amount, authorized int64) error {
	return m.action("release", uid, business, key, fingerprint, label, amount, authorized)
}
func (m *runtimeTestMoney) RefundFunds(_ context.Context, uid int64, business, key, fingerprint, label string, amount, authorized int64) error {
	return m.action("refund", uid, business, key, fingerprint, label, amount, authorized)
}
func (m *runtimeTestMoney) FundsState(_ context.Context, _ int64, business string) (int64, int64, int64, string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	fund, exists := m.funds[business]
	if !exists {
		return 0, 0, 0, "", ErrNotFound
	}
	return fund.reserved, fund.debited, fund.refunded, fund.state, nil
}
func (m *runtimeTestMoney) AvailableBalance(context.Context, int64) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return rating.Yuan(m.available()), nil
}

type runtimeTestLegacy struct {
	mu      sync.Mutex
	exists  bool
	lookup  error
	receipt meter.Usage
	calls   []string
}

func (l *runtimeTestLegacy) called(method string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.calls = append(l.calls, method)
	return nil
}
func (l *runtimeTestLegacy) LegacyCharge(context.Context, int64, string) (meter.Usage, bool, error) {
	return l.receipt, l.exists, l.lookup
}
func (l *runtimeTestLegacy) Begin(context.Context, int64, string, string) error {
	return l.called("begin")
}
func (l *runtimeTestLegacy) BeginQuoted(context.Context, int64, string, string, meter.Usage) error {
	return l.called("begin_quoted")
}
func (l *runtimeTestLegacy) BeginText(context.Context, int64, string, string, meter.Usage) error {
	return l.called("begin_text")
}
func (l *runtimeTestLegacy) Reserve(context.Context, int64, string, meter.Usage) error {
	return l.called("reserve")
}
func (l *runtimeTestLegacy) ReserveUnknown(context.Context, int64, string, meter.Usage) error {
	return l.called("reserve_unknown")
}
func (l *runtimeTestLegacy) EnsureQuoted(context.Context, int64, string, string, meter.Usage) (meter.Usage, error) {
	return l.receipt, l.called("ensure_quoted")
}
func (l *runtimeTestLegacy) Observe(context.Context, int64, string, meter.Usage) error {
	return l.called("observe")
}
func (l *runtimeTestLegacy) Finish(context.Context, int64, string) error {
	return l.called("finish")
}
func (l *runtimeTestLegacy) Refund(context.Context, int64, string) (meter.Usage, error) {
	return l.receipt, l.called("refund")
}

func runtimeFixture(t *testing.T) (*runtime, *runtimeTestMoney) {
	t.Helper()
	money := &runtimeTestMoney{balance: 10000000, funds: map[string]runtimeTestFund{}, actions: map[string]string{}}
	module, err := New(t.TempDir(), nil, money, runtimeTestInventory{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return module.Runtime(nil), money
}

func runtimeQuoted(t *testing.T, template rating.Template, expected map[string]int64) meter.Usage {
	t.Helper()
	v, err := rating.BuildTemplate(template, "model:test", "retail", "text")
	if err != nil {
		t.Fatal(err)
	}
	result, err := rating.Evaluate(rating.Evaluation{Version: v, Quantities: expected, Reserve: true})
	if err != nil {
		t.Fatal(err)
	}
	q, err := rating.MakeQuote(v, nil, expected, result.TotalMicros)
	if err != nil {
		t.Fatal(err)
	}
	return meter.Usage{Billing: &rating.Settlement{Quote: &q, Payer: "site", Purpose: "user"}}
}

func TestRuntimeTemplatesSettleWithFrozenPricingAndWalletReceipt(t *testing.T) {
	for _, mode := range []string{"request", "tokens", "duration"} {
		t.Run(mode, func(t *testing.T) {
			r, money := runtimeFixture(t)
			ctx := context.Background()
			quote := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "1"}, map[string]int64{rating.InvocationCount: 1})
			usage := meter.Usage{Status: "succeeded"}
			want := int64(1000000)
			switch mode {
			case "tokens":
				quote = runtimeQuoted(t, rating.Template{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}, map[string]int64{rating.InputTokens: 1000000, rating.OutputTokens: 1000000})
				input, output := 500000, 500000
				usage.InputTokens, usage.OutputTokens, want = &input, &output, 1500000
			case "duration":
				quote = runtimeQuoted(t, rating.Template{Mode: "per_second", UnitPrice: "0.5", DurationMetric: rating.RequestedDuration}, map[string]int64{rating.RequestedDuration: 5000})
				receiptDuration := int64(99000)
				usage.DurationMS, want = &receiptDuration, 2500000
			}
			if err := r.BeginQuoted(ctx, 1, mode, "模型调用", quote); err != nil {
				t.Fatal(err)
			}
			if err := r.Observe(ctx, 1, mode, usage); err != nil {
				t.Fatal(err)
			}
			receipt, err := r.Receipt(ctx, 1, mode)
			if err != nil || !receipt.Settled || receipt.ActualCost != rating.Yuan(want) || money.balance != 10000000-want || receipt.Billing == nil || receipt.Billing.Result.TotalMicros != want {
				t.Fatalf("receipt=%+v balance=%d err=%v", receipt, money.balance, err)
			}
			if err := r.Observe(ctx, 1, mode, usage); err != nil || money.balance != 10000000-want {
				t.Fatalf("duplicate observation: %v balance=%d", err, money.balance)
			}
		})
	}
}

func TestRuntimeRejectsDuplicateDispatchAndResumesOriginalRecord(t *testing.T) {
	r, money := runtimeFixture(t)
	ctx := context.Background()
	quote := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "1"}, map[string]int64{rating.InvocationCount: 1})
	if err := r.BeginText(ctx, 1, "call", "模型调用", quote); err != nil {
		t.Fatal(err)
	}
	if err := r.BeginText(ctx, 1, "call", "模型调用", quote); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate accepted request could dispatch again: %v", err)
	}
	changed := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "9"}, map[string]int64{rating.InvocationCount: 1})
	recovered, err := r.EnsureQuoted(ctx, 1, "call", "模型调用", changed)
	if err != nil || recovered.Billing.Quote.ReservedMicros != 1000000 || len(money.funds) != 1 || money.balance != 10000000 {
		t.Fatalf("recovery repriced or re-reserved: %+v %v", recovered, err)
	}
}

func TestRuntimeUnknownReceiptNeverSettlesEstimateAndLegacyPrecisionRemainsExact(t *testing.T) {
	r, money := runtimeFixture(t)
	ctx := context.Background()
	if err := r.Begin(ctx, 1, "unknown", "旧渠道"); err != nil {
		t.Fatal(err)
	}
	u := meter.Usage{Status: "succeeded", EstimatedCost: "1.23"}
	if err := r.Observe(ctx, 1, "unknown", u); !errors.Is(err, ErrReview) {
		t.Fatalf("missing actual usage must need review: %v", err)
	}
	before, err := r.Receipt(ctx, 1, "unknown")
	if err != nil || before.Settled || before.ActualCost != "" || before.EstimatedCost != "" || money.balance != 10000000 {
		t.Fatalf("estimate became actual: %+v %v", before, err)
	}
	u.Settled, u.ActualCost, u.CostSource = true, "1.23456701", "provider"
	if err := r.Observe(ctx, 1, "unknown", u); err != nil {
		t.Fatal(err)
	}
	after, err := r.Receipt(ctx, 1, "unknown")
	if err != nil || !after.Settled || after.ActualCost != "1.234568" || money.balance != 8765432 {
		t.Fatalf("legacy exact ceiling: %+v %v balance=%d", after, err, money.balance)
	}
}

func TestRuntimeAuthorizationAndWalletFailureNeverPretendSettled(t *testing.T) {
	for _, mode := range []string{"authorization", "wallet_failure"} {
		t.Run(mode, func(t *testing.T) {
			r, money := runtimeFixture(t)
			ctx := context.Background()
			quote := runtimeQuoted(t, rating.Template{Mode: "per_token", InputPrice: "1", OutputPrice: "0"}, map[string]int64{rating.InputTokens: 100, rating.OutputTokens: 0})
			if err := r.BeginQuoted(ctx, 1, "call", "模型调用", quote); err != nil {
				t.Fatal(err)
			}
			input, output := 200, 0
			if mode == "wallet_failure" {
				input, money.failDebit = 50, true
			}
			if err := r.Observe(ctx, 1, "call", meter.Usage{Status: "succeeded", InputTokens: &input, OutputTokens: &output}); !errors.Is(err, ErrReview) {
				t.Fatalf("not settled must return review: %v", err)
			}
			receipt, err := r.Receipt(ctx, 1, "call")
			if err != nil || receipt.Settled || receipt.ActualCost != "" || receipt.Billing.Result.TotalMicros != int64(input) || money.balance != 10000000 {
				t.Fatalf("calculation masqueraded as wallet charge: %+v %v balance=%d", receipt, err, money.balance)
			}
		})
	}
}

func TestRuntimeRefundUsesExplicitPolicyAndUnknownOutcomeKeepsHold(t *testing.T) {
	for _, mode := range []string{"storage_charge", "storage_refund", "unknown", "legacy_unknown"} {
		t.Run(mode, func(t *testing.T) {
			r, money := runtimeFixture(t)
			ctx := context.Background()
			quote := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "1"}, map[string]int64{rating.InvocationCount: 1})
			if mode == "storage_refund" {
				quote.Billing.Quote.Version.Policy.StorageFailure = "refund"
			}
			if mode == "legacy_unknown" {
				quote.Billing.Quote.Version.Legacy = true
			}
			if err := r.BeginQuoted(ctx, 1, "call", "模型调用", quote); err != nil {
				t.Fatal(err)
			}
			if mode == "storage_charge" || mode == "storage_refund" {
				if err := r.Observe(ctx, 1, "call", meter.Usage{Status: "succeeded_storage_failed"}); err != nil {
					t.Fatal(err)
				}
			}
			receipt, err := r.Refund(ctx, 1, "call")
			switch mode {
			case "storage_charge":
				if err != nil || !receipt.Settled || receipt.ActualCost != "1.000000" || money.balance != 9000000 {
					t.Fatalf("successful storage-charge policy refunded: %+v %v", receipt, err)
				}
			case "unknown":
				if !errors.Is(err, ErrReview) || receipt.Settled || money.funds["call"].reserved != 1000000 || money.balance != 10000000 {
					t.Fatalf("unknown outcome released hold: %+v %v", receipt, err)
				}
			default:
				if err != nil || !receipt.Settled || receipt.ActualCost != "0.000000" || money.balance != 10000000 {
					t.Fatalf("refund policy did not release: %+v %v", receipt, err)
				}
			}
		})
	}
}

func TestRuntimeLegacyIdentityUsesOnlyOriginalWallet(t *testing.T) {
	r, money := runtimeFixture(t)
	legacy := &runtimeTestLegacy{exists: true, receipt: meter.Usage{Settled: true, ActualCost: "0.3"}}
	r.legacy = legacy
	ctx := context.Background()
	methods := []func() error{
		func() error { return r.Begin(ctx, 1, "old", "旧任务") },
		func() error { return r.BeginQuoted(ctx, 1, "old", "旧任务", meter.Usage{}) },
		func() error { return r.BeginText(ctx, 1, "old", "旧任务", meter.Usage{}) },
		func() error { return r.Reserve(ctx, 1, "old", meter.Usage{}) },
		func() error { return r.ReserveUnknown(ctx, 1, "old", meter.Usage{}) },
		func() error { _, err := r.EnsureQuoted(ctx, 1, "old", "旧任务", meter.Usage{}); return err },
		func() error { return r.Observe(ctx, 1, "old", meter.Usage{}) },
		func() error { return r.Finish(ctx, 1, "old") },
		func() error { _, err := r.Refund(ctx, 1, "old"); return err },
	}
	for _, method := range methods {
		if err := method(); err != nil {
			t.Fatal(err)
		}
	}
	u, err := r.Receipt(ctx, 1, "old")
	if err != nil || u.ActualCost != "0.3" || len(legacy.calls) != len(methods) || len(money.funds) != 0 {
		t.Fatalf("legacy double reserved: %+v %v calls=%v funds=%v", u, err, legacy.calls, money.funds)
	}
	if _, err := r.svc.Record(ctx, 1, "old"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("legacy record recreated as new billing: %v", err)
	}
	legacy.exists, legacy.lookup = false, ErrReview
	if err := r.Begin(ctx, 1, "unknown", "调用"); !errors.Is(err, ErrReview) || len(money.funds) != 0 {
		t.Fatalf("lookup failure fell through to new wallet: %v", err)
	}
}

func TestRuntimeFactsRepairsOnlyLegacyPlaceholdersAndPreservesSourceIdentity(t *testing.T) {
	r, _ := runtimeFixture(t)
	ctx := context.Background()
	quote := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "1"}, map[string]int64{rating.InvocationCount: 1})
	if err := r.BeginQuoted(ctx, 1, "call", "模型调用", quote); err != nil {
		t.Fatal(err)
	}
	fact := rating.Fact{OperationID: "legacy:upstream", InvocationID: "legacy:upstream", AttemptID: "legacy:upstream", ReceiptID: "final", Metric: rating.InvocationCount, Quantity: 1, Source: rating.SourceSuccess, Final: true}
	u := meter.Usage{Status: "succeeded", Billing: &rating.Settlement{OperationID: "legacy:upstream", InvocationID: "legacy:upstream", AttemptID: "legacy:upstream", Facts: []rating.Fact{fact}}}
	if err := r.Observe(ctx, 1, "call", u); err != nil {
		t.Fatal(err)
	}
	receipt, err := r.Receipt(ctx, 1, "call")
	if err != nil || !receipt.Settled || receipt.Billing.Facts[0].OperationID != "call" || receipt.Billing.Facts[0].InvocationID != "call" || receipt.Billing.Facts[0].Version != 2 {
		t.Fatalf("placeholder normalization: %+v %v", receipt, err)
	}
	u.Billing.OperationID = "other-operation"
	if err := r.Observe(ctx, 1, "call", u); !errors.Is(err, ErrConflict) {
		t.Fatalf("real foreign identity silently rewritten: %v", err)
	}
}

func TestRuntimePendingAndFinalReceiptsUseDistinctVersions(t *testing.T) {
	r, _ := runtimeFixture(t)
	ctx := context.Background()
	quote := runtimeQuoted(t, rating.Template{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}, map[string]int64{rating.InputTokens: 100, rating.OutputTokens: 100})
	if err := r.BeginQuoted(ctx, 1, "stream", "模型调用", quote); err != nil {
		t.Fatal(err)
	}
	input, output := 10, 20
	if err := r.Observe(ctx, 1, "stream", meter.Usage{Status: "processing", InputTokens: &input}); err != nil {
		t.Fatalf("normal intermediate usage blocked stream: %v", err)
	}
	intermediate, err := r.svc.Record(ctx, 1, "stream")
	if err != nil || len(intermediate.Settlement.Facts) != 1 || intermediate.Settlement.Facts[0].Final || intermediate.Settlement.Facts[0].Version != 1 || intermediate.Settlement.UsageStatus != "incomplete" || intermediate.Settlement.Status != "dispatched" || intermediate.Settlement.ReviewReason != "" {
		t.Fatalf("intermediate facts not durably distinguished: %+v %v", intermediate, err)
	}
	input = 30
	if err := r.Observe(ctx, 1, "stream", meter.Usage{Status: "succeeded", InputTokens: &input, OutputTokens: &output}); err != nil {
		t.Fatal(err)
	}
	receipt, err := r.Receipt(ctx, 1, "stream")
	if err != nil || !receipt.Settled || receipt.ActualCost != "0.000070" {
		t.Fatalf("stream final: %+v %v", receipt, err)
	}
}

func TestRuntimeNormalPendingReceiptsPersistAndAllowExternalPollingToContinue(t *testing.T) {
	for _, phase := range []string{"pending", "queued", "running", "processing"} {
		t.Run(phase, func(t *testing.T) {
			r, money := runtimeFixture(t)
			ctx := context.Background()
			quote := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "1"}, map[string]int64{rating.InvocationCount: 1})
			if err := r.BeginQuoted(ctx, 1, "image", "图片任务", quote); err != nil {
				t.Fatal(err)
			}
			quote.Status = phase
			if err := r.Observe(ctx, 1, "image", quote); err != nil {
				t.Fatalf("quote or provider progress stopped the operation: %v", err)
			}
			pending, err := r.svc.Record(ctx, 1, "image")
			if err != nil || pending.Settlement.ExecutionStatus != phase || pending.Settlement.Status != "dispatched" || pending.Settlement.UsageStatus != "incomplete" || money.balance != 10000000 || money.funds["image"].debited != 0 {
				t.Fatalf("pending receipt charged or lost: %+v err=%v", pending, err)
			}
			if err := r.Observe(ctx, 1, "image", meter.Usage{Status: "succeeded"}); err != nil {
				t.Fatal(err)
			}
			u, err := r.Receipt(ctx, 1, "image")
			if err != nil || !u.Settled || u.ActualCost != "1.000000" || money.balance != 9000000 {
				t.Fatalf("final receipt failed to settle after progress: %+v %v", u, err)
			}
		})
	}
}

func TestRuntimeReceiptIncludesAdditionalAuthorizationAndRefunds(t *testing.T) {
	r, money := runtimeFixture(t)
	ctx := context.Background()
	quote := runtimeQuoted(t, rating.Template{Mode: "per_token", InputPrice: "1", OutputPrice: "0"}, map[string]int64{rating.InputTokens: 100, rating.OutputTokens: 0})
	if err := r.BeginQuoted(ctx, 1, "call", "模型调用", quote); err != nil {
		t.Fatal(err)
	}
	input, output := 200, 0
	if err := r.Observe(ctx, 1, "call", meter.Usage{Status: "succeeded", InputTokens: &input, OutputTokens: &output}); !errors.Is(err, ErrReview) {
		t.Fatal(err)
	}
	current, err := r.svc.Record(ctx, 1, "call")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.svc.Authorize(ctx, 1, "call", AuthorizeReq{Fingerprint: current.Fingerprint, AdditionalMicros: 100, IdempotencyKey: "additional-authority-1"}); err != nil {
		t.Fatal(err)
	}
	u, err := r.Receipt(ctx, 1, "call")
	if err != nil || !u.Settled || u.ActualCost != "0.000200" || len(money.funds) != 2 || money.balance != 9999800 {
		t.Fatalf("separate difference fund not included: %+v %v balance=%d", u, err, money.balance)
	}
	current, _ = r.svc.Record(ctx, 1, "call")
	if _, err := r.svc.Review(ctx, 1, "call", ReviewReq{Fingerprint: current.Fingerprint, Action: "refund", Reason: "已核对，原额退回"}); err != nil {
		t.Fatal(err)
	}
	u, err = r.Receipt(ctx, 1, "call")
	if err != nil || !u.Settled || u.ActualCost != "0.000000" || u.RefundedCost != "0.000200" || money.balance != 10000000 {
		t.Fatalf("separate refunds not included: %+v %v balance=%d", u, err, money.balance)
	}
}

func TestRuntimeFreeAndOwnedModelsDoNotRequireWalletBalance(t *testing.T) {
	for _, payer := range []string{"site", "user_owned", "platform"} {
		t.Run(payer, func(t *testing.T) {
			r, money := runtimeFixture(t)
			money.balance = -100
			ctx := context.Background()
			quote := runtimeQuoted(t, rating.Template{Mode: "per_token", InputPrice: "0", OutputPrice: "0"}, nil)
			quote.Billing.Payer = payer
			if err := r.BeginText(ctx, 1, "free", "免费或个人模型", quote); err != nil {
				t.Fatal(err)
			}
			if err := r.Observe(ctx, 1, "free", meter.Usage{Status: "succeeded"}); !errors.Is(err, ErrReview) {
				t.Fatalf("missing token facts must remain incomplete: %v", err)
			}
			u, err := r.Receipt(ctx, 1, "free")
			if err != nil || money.balance != -100 || len(u.Billing.Facts) != 1 || u.Billing.Result.Status != "review" {
				t.Fatalf("free fee fabricated token counts: %+v %v", u, err)
			}
			if payer != "site" && (len(money.funds) != 0 || !u.Settled || u.ActualCost != "0.000000") {
				t.Fatalf("owned or platform request entered site wallet: %+v funds=%v", u, money.funds)
			}
		})
	}
}

func TestRuntimeUnknownCurrencyDoesNotBecomeCNYActualCost(t *testing.T) {
	r, _ := runtimeFixture(t)
	ctx := context.Background()
	quote := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "1"}, map[string]int64{rating.InvocationCount: 1})
	if err := r.BeginQuoted(ctx, 1, "call", "模型调用", quote); err != nil {
		t.Fatal(err)
	}
	amount := int64(123)
	u := meter.Usage{Status: "succeeded", Billing: &rating.Settlement{Cost: &rating.Cost{Status: "actual", Currency: "USD", ReportedAmount: "0.000123", ActualMicros: &amount}}}
	if err := r.Observe(ctx, 1, "call", u); err != nil {
		t.Fatal(err)
	}
	receipt, err := r.Receipt(ctx, 1, "call")
	if err != nil || receipt.Billing.Cost == nil || receipt.Billing.Cost.Status != "unknown" || receipt.Billing.Cost.ActualMicros != nil || receipt.Billing.Cost.ReportedAmount != "0.000123" || u.Billing.Cost.ActualMicros == nil {
		t.Fatalf("unknown cost mislabeled or source mutated: %+v %v", receipt.Billing, err)
	}
}

func TestRuntimeRestartKeepsOriginalPriceAndCannotRedispatch(t *testing.T) {
	r, money := runtimeFixture(t)
	ctx := context.Background()
	quote := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "1"}, map[string]int64{rating.InvocationCount: 1})
	if err := r.BeginQuoted(ctx, 1, "call", "模型调用", quote); err != nil {
		t.Fatal(err)
	}
	repository := r.svc.repo.(*repository)
	module, err := New(filepath.Dir(repository.root), nil, money, runtimeTestInventory{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	restarted := module.Runtime(nil)
	if err := restarted.svc.Recover(ctx); err != nil {
		t.Fatal(err)
	}
	changed := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "2"}, map[string]int64{rating.InvocationCount: 1})
	u, err := restarted.EnsureQuoted(ctx, 1, "call", "模型调用", changed)
	if err != nil || u.Billing.Quote.Version.Items[0].RateMicros != 1000000 || money.funds["call"].reserved != 1000000 {
		t.Fatalf("restart changed frozen price: %+v %v", u, err)
	}
	if err := restarted.BeginQuoted(ctx, 1, "call", "模型调用", quote); !errors.Is(err, ErrConflict) {
		t.Fatalf("restart redispatched upstream write: %v", err)
	}
	if err := restarted.Observe(ctx, 1, "call", meter.Usage{Status: "succeeded"}); err != nil {
		t.Fatal(err)
	}
	if money.balance != 9000000 {
		t.Fatalf("recovery duplicated charge: %d", money.balance)
	}
}

func TestRuntimeLegacyUnknownExposureFreezesBudgetWithoutChangingFirstReservation(t *testing.T) {
	r, money := runtimeFixture(t)
	ctx := context.Background()
	quote := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "1"}, map[string]int64{rating.InvocationCount: 1})
	ceiling := int64(3000000)
	quote.Billing.Quote.Version.Legacy = true
	quote.Billing.Quote.LegacyUnknownExposure = true
	quote.Billing.Quote.LegacyAuthorizationCeiling = &ceiling
	if err := r.BeginQuoted(ctx, 1, "call", "旧候选价组", quote); err != nil {
		t.Fatal(err)
	}
	if fund := money.funds["call"]; fund.reserved != 1000000 || fund.authorized != 3000000 {
		t.Fatalf("first candidate reserve changed or ceiling ignored: %+v", fund)
	}
	if err := r.BeginQuoted(ctx, 1, "call", "旧候选价组", quote); !errors.Is(err, ErrConflict) || money.funds["call"].authorized != 3000000 {
		t.Fatalf("duplicate begin recomputed budget: %v %+v", err, money.funds["call"])
	}
	if err := r.ReserveUnknown(ctx, 1, "call", meter.Usage{}); err != nil {
		t.Fatal(err)
	}
	if fund := money.funds["call"]; fund.reserved != 3000000 || fund.authorized != 3000000 {
		t.Fatalf("unknown fallback did not use original authorization: %+v", fund)
	}
	if err := r.Observe(ctx, 1, "call", meter.Usage{Status: "succeeded", CostSource: "provider", ActualCost: "2", Settled: true}); err != nil {
		t.Fatal(err)
	}
	u, err := r.Receipt(ctx, 1, "call")
	if err != nil || u.ActualCost != "2.000000" || money.balance != 8000000 {
		t.Fatalf("legacy candidate actual changed: %+v %v", u, err)
	}
}

func TestRuntimeLegacyZeroCeilingAllowsFirstFreeCandidateAndRejectsPaidUnknownFallback(t *testing.T) {
	r, money := runtimeFixture(t)
	money.balance = 10000000
	ctx := context.Background()
	quote := runtimeQuoted(t, rating.Template{Mode: "per_request", UnitPrice: "0"}, map[string]int64{rating.InvocationCount: 1})
	ceiling := int64(0)
	quote.Billing.Quote.Version.Legacy = true
	quote.Billing.Quote.LegacyUnknownExposure = true
	quote.Billing.Quote.LegacyAuthorizationCeiling = &ceiling
	if err := r.BeginQuoted(ctx, 1, "free", "免费首候选", quote); err != nil {
		t.Fatal(err)
	}
	if fund := money.funds["free"]; fund.reserved != 0 || fund.authorized != 0 {
		t.Fatalf("explicit zero ceiling increased to balance: %+v", fund)
	}
	if err := r.ReserveUnknown(ctx, 1, "free", meter.Usage{}); !errors.Is(err, ErrReview) {
		t.Fatalf("paid unknown fallback allowed without budget: %v", err)
	}
	if err := r.Observe(ctx, 1, "free", meter.Usage{Status: "succeeded"}); err != nil {
		t.Fatal(err)
	}
	if money.balance != 10000000 {
		t.Fatal("free candidate charged")
	}
}

func runtimeUnknownQuote(t *testing.T) meter.Usage {
	t.Helper()
	v, err := rating.BuildTemplate(rating.Template{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}, "model:token-image", "retail", "image")
	if err != nil {
		t.Fatal(err)
	}
	return meter.Usage{Billing: &rating.Settlement{Payer: "site", Quote: &rating.Quote{Version: v, Subject: v.Subject, AuthorizationSource: "available_balance"}}}
}

func TestRuntimeNewUnknownQuoteFreezesAvailableBudgetAndHonorsEveryCeiling(t *testing.T) {
	for _, mode := range []string{"available", "quote_ceiling", "context_ceiling", "explicit", "zero_explicit", "zero_ceiling", "zero_balance"} {
		t.Run(mode, func(t *testing.T) {
			r, money := runtimeFixture(t)
			ctx := context.Background()
			u := runtimeUnknownQuote(t)
			want := int64(10000000)
			if mode == "quote_ceiling" {
				want = 2000000
				u.Billing.Quote.AuthorizationCeilingMicros = &want
			}
			if mode == "context_ceiling" {
				want = 1000000
				quoteCap := int64(2000000)
				u.Billing.Quote.AuthorizationCeilingMicros = &quoteCap
				ctx = chat.WithCostCeiling(ctx, want)
			}
			if mode == "explicit" || mode == "zero_explicit" {
				want = 250000
				if mode == "zero_explicit" {
					want = 0
				}
				u.Billing.Quote.AuthorizedMicros = want
				u.Billing.Quote.AuthorizationSource = "explicit_authorization"
			}
			if mode == "zero_ceiling" {
				want = 0
				u.Billing.Quote.AuthorizationCeilingMicros = &want
			}
			if mode == "zero_balance" {
				money.balance, want = 0, 0
			}
			err := r.BeginQuoted(ctx, 1, "call", "未知Token媒体费", u)
			if want == 0 {
				if !errors.Is(err, ErrReview) || len(money.funds) != 0 {
					t.Fatalf("zero budget expanded or dispatched: %v funds=%v", err, money.funds)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			accepted, err := r.Receipt(ctx, 1, "call")
			if err != nil || accepted.EstimatedCost != "" || accepted.Billing.Quote.EstimateKnown || accepted.Billing.Quote.ReservedMicros != want || accepted.Billing.Quote.AuthorizedMicros != want || money.funds["call"].reserved != want {
				t.Fatalf("budget represented as estimate or ceiling ignored: %+v %v fund=%+v", accepted, err, money.funds["call"])
			}
			if err := r.ReserveUnknown(ctx, 1, "call", u); err != nil {
				t.Fatalf("same frozen unknown quote rejected before request: %v", err)
			}
			input, output := 100, 100
			if err := r.Observe(ctx, 1, "call", meter.Usage{Status: "succeeded", InputTokens: &input, OutputTokens: &output}); err != nil {
				t.Fatal(err)
			}
			if fund := money.funds["call"]; fund.reserved != 0 || fund.debited != 300 || money.balance != 9999700 {
				t.Fatalf("unused conservative reserve not released: %+v balance=%d", fund, money.balance)
			}
		})
	}
}

type runtimeBudgetRaceMoney struct {
	*runtimeTestMoney
	arrived chan struct{}
	proceed chan struct{}
}

func (m *runtimeBudgetRaceMoney) AvailableBalance(ctx context.Context, uid int64) (string, error) {
	value, err := m.runtimeTestMoney.AvailableBalance(ctx, uid)
	m.arrived <- struct{}{}
	select {
	case <-m.proceed:
		return value, err
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

func TestRuntimeConcurrentUnknownBudgetsCannotReserveTheSameBalance(t *testing.T) {
	base := &runtimeTestMoney{balance: 10000000, funds: map[string]runtimeTestFund{}, actions: map[string]string{}}
	money := &runtimeBudgetRaceMoney{runtimeTestMoney: base, arrived: make(chan struct{}, 2), proceed: make(chan struct{})}
	module, err := New(t.TempDir(), nil, money, runtimeTestInventory{}, nil)
	if err != nil {
		t.Fatal(err)
	}
	r := module.Runtime(nil)
	u := runtimeUnknownQuote(t)
	results := make(chan error, 2)
	for _, id := range []string{"first", "second"} {
		go func() { results <- r.BeginQuoted(context.Background(), 1, id, "未知Token媒体费", u) }()
	}
	<-money.arrived
	<-money.arrived
	close(money.proceed)
	success := 0
	for range 2 {
		if err := <-results; err == nil {
			success++
		} else if !errors.Is(err, ErrReview) {
			t.Fatal(err)
		}
	}
	if success != 1 || len(base.funds) != 1 || base.available() != 0 || base.balance != 10000000 {
		t.Fatalf("one balance reserved twice: success=%d funds=%v balance=%d", success, base.funds, base.balance)
	}
}

func TestRuntimeCumulativeReceiptIdentitySurvivesLateUpstreamTaskID(t *testing.T) {
	r, money := runtimeFixture(t)
	ctx := context.Background()
	quote := runtimeQuoted(t, rating.Template{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}, map[string]int64{rating.InputTokens: 100, rating.OutputTokens: 100})
	if err := r.BeginQuoted(ctx, 1, "call", "模型调用", quote); err != nil {
		t.Fatal(err)
	}
	first := rating.Fact{Metric: rating.InputTokens, Quantity: 10, Source: rating.SourceProvider, ReceiptID: "final", Version: 1, Kind: "cumulative"}
	if err := r.Observe(ctx, 1, "call", meter.Usage{Status: "queued", Billing: &rating.Settlement{Facts: []rating.Fact{first}}}); err != nil {
		t.Fatal(err)
	}
	final := first
	final.ReceiptID, final.Version, final.Quantity, final.Final = "assigned-upstream-task", 2, 20, true
	output := 20
	u := meter.Usage{Status: "succeeded", TaskID: "assigned-upstream-task", OutputTokens: &output, Billing: &rating.Settlement{Facts: []rating.Fact{final}}}
	if err := r.Observe(ctx, 1, "call", u); err != nil {
		t.Fatal(err)
	}
	if u.TaskID != "assigned-upstream-task" || u.Billing.Facts[0].ReceiptID != "assigned-upstream-task" {
		t.Fatal("normalization overwrote caller's original upstream audit identity")
	}
	if money.balance != 9999940 {
		t.Fatalf("late assigned task broke usage stream: %d", money.balance)
	}
	conflict := final
	conflict.Quantity = 21
	u.Billing.Facts = []rating.Fact{conflict}
	if err := r.Observe(ctx, 1, "call", u); !errors.Is(err, ErrReview) {
		t.Fatalf("real same-version quantity conflict was hidden: %v", err)
	}
}
