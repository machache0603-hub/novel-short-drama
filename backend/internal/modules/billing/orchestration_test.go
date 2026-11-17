package billing

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"path/filepath"
	"sync"
	"testing"

	"backend/internal/pkg/rating"
)

type ledgerTestFund struct {
	reserved, debited, refunded, authorized int64
	state                                   string
}
type ledgerTestMoney struct {
	mu          sync.Mutex
	balance     int64
	funds       map[string]ledgerTestFund
	actions     map[string]string
	commitCount map[string]int
	failBefore  string
}

func newLedgerTestMoney() *ledgerTestMoney {
	return &ledgerTestMoney{balance: 10000000, funds: map[string]ledgerTestFund{}, actions: map[string]string{}, commitCount: map[string]int{}}
}
func (m *ledgerTestMoney) FundsActionRejected(err error) bool { return errors.Is(err, ErrInvalid) }
func (m *ledgerTestMoney) AvailableBalance(context.Context, int64) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	n := m.balance
	for _, f := range m.funds {
		n -= f.reserved
	}
	return rating.Yuan(n), nil
}
func (m *ledgerTestMoney) FundsState(_ context.Context, _ int64, id string) (int64, int64, int64, string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	f := m.funds[id]
	return f.reserved, f.debited, f.refunded, f.state, nil
}
func (m *ledgerTestMoney) apply(kind, id, key, fp, label string, amount, auth int64) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	signature := rating.Fingerprint([]any{kind, id, fp, label, amount, auth})
	if old, ok := m.actions[key]; ok {
		if old != signature {
			return ErrConflict
		}
		return nil
	}
	if m.failBefore == kind {
		m.failBefore = ""
		return errors.New("模拟钱包暂不可用")
	}
	f := m.funds[id]
	if kind != "reserve" && f.state == "" {
		return ErrNotFound
	}
	if kind != "reserve" && f.authorized != auth {
		return ErrConflict
	}
	available := m.balance
	for _, v := range m.funds {
		available -= v.reserved
	}
	switch kind {
	case "reserve":
		if f.state != "" || amount > auth || amount > available {
			return ErrInvalid
		}
		f.reserved, f.authorized, f.state = amount, auth, "reserved"
	case "adjust":
		if amount > auth || amount > available+f.reserved {
			return ErrInvalid
		}
		f.reserved = amount
	case "debit":
		if amount > auth || amount > available+f.reserved {
			return ErrInvalid
		}
		f.reserved, f.debited, f.state = 0, amount, "debited"
		m.balance -= amount
	case "release":
		if f.debited > 0 {
			return ErrConflict
		}
		f.reserved, f.state = 0, "released"
	case "refund":
		if amount > f.debited-f.refunded {
			return ErrConflict
		}
		f.refunded += amount
		f.reserved = 0
		f.state = "refunded"
		m.balance += amount
	default:
		return ErrInvalid
	}
	m.funds[id] = f
	m.actions[key] = signature
	m.commitCount[kind]++
	return nil
}
func (m *ledgerTestMoney) ReserveFunds(_ context.Context, _ int64, id, key, fp, label string, n, a int64) error {
	return m.apply("reserve", id, key, fp, label, n, a)
}
func (m *ledgerTestMoney) AdjustFunds(_ context.Context, _ int64, id, key, fp, label string, n, a int64) error {
	return m.apply("adjust", id, key, fp, label, n, a)
}
func (m *ledgerTestMoney) DebitFunds(_ context.Context, _ int64, id, key, fp, label string, n, a int64) error {
	return m.apply("debit", id, key, fp, label, n, a)
}
func (m *ledgerTestMoney) ReleaseFunds(_ context.Context, _ int64, id, key, fp, label string, n, a int64) error {
	return m.apply("release", id, key, fp, label, n, a)
}
func (m *ledgerTestMoney) RefundFunds(_ context.Context, _ int64, id, key, fp, label string, n, a int64) error {
	return m.apply("refund", id, key, fp, label, n, a)
}

type ledgerTestInventory struct{ list []rating.Offering }

func (i *ledgerTestInventory) BillingOfferings(context.Context) ([]rating.Offering, error) {
	return i.list, nil
}
func ledgerService(t *testing.T) (*service, *ledgerTestMoney) {
	t.Helper()
	m := newLedgerTestMoney()
	return &service{repo: &repository{root: filepath.Join(t.TempDir(), "billing")}, money: m, inventory: &ledgerTestInventory{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}, m
}
func testVersion(t *testing.T, mode string) rating.Version {
	t.Helper()
	v, e := rating.BuildTemplate(rating.Template{Mode: mode, UnitPrice: "0.1", InputPrice: "1", OutputPrice: "2", DurationMetric: rating.RequestedDuration}, "route-text:model", "retail", "text")
	if e != nil {
		t.Fatal(e)
	}
	v.ID = "frozen-v1"
	return v
}
func testSettlement(t *testing.T, v rating.Version, id string) rating.Settlement {
	t.Helper()
	expected := map[string]int64{rating.InvocationCount: 1, rating.InputTokens: 100, rating.OutputTokens: 100, rating.RequestedDuration: 1000}
	q, e := rating.MakeQuote(v, nil, expected, 1000000)
	if e != nil {
		t.Fatal(e)
	}
	return rating.Settlement{OperationID: "send", InvocationID: id, Payer: "site", Purpose: "user", Quote: &q}
}
func successFacts(v rating.Settlement, id string, input, output int64) rating.Settlement {
	b := rating.Settlement{OperationID: v.OperationID, InvocationID: id, AttemptID: id + ":winner", ExecutionStatus: "succeeded"}
	for metric, n := range map[string]int64{rating.InvocationCount: 1, rating.InputTokens: input, rating.OutputTokens: output, rating.RequestedDuration: 1000} {
		source := rating.SourceProvider
		if metric == rating.InvocationCount {
			source = rating.SourceSuccess
		}
		if metric == rating.RequestedDuration {
			source = rating.SourceRequest
		}
		b.Facts = append(b.Facts, rating.Fact{OperationID: v.OperationID, InvocationID: id, AttemptID: b.AttemptID, Metric: metric, Quantity: n, Source: source, ReceiptID: "receipt", Version: 2, Kind: "cumulative", Final: true})
	}
	return b
}

func TestThreeTemplatesUseOneSettlementAndReplay(t *testing.T) {
	for _, mode := range []string{"per_request", "per_second", "per_token"} {
		t.Run(mode, func(t *testing.T) {
			s, m := ledgerService(t)
			ctx := context.Background()
			b := testSettlement(t, testVersion(t, mode), "call")
			first, e := s.Begin(ctx, 1, "call", "调用", b)
			if e != nil || !first.DispatchAllowed {
				t.Fatal(first, e)
			}
			again, e := s.Begin(ctx, 1, "call", "调用", b)
			if e != nil || again.DispatchAllowed {
				t.Fatal("duplicate permits upstream dispatch", again, e)
			}
			receipt := successFacts(b, "call", 10, 20)
			result, e := s.Observe(ctx, 1, "call", receipt)
			if e != nil || result.Settlement.Status != "settled" {
				t.Fatal(result, e)
			}
			amount := int64(100000)
			if mode == "per_token" {
				amount = 50
			}
			if result.Settlement.Result.TotalMicros != amount {
				t.Fatal(result.Settlement.Result)
			}
			for range 3 {
				if _, e = s.Observe(ctx, 1, "call", receipt); e != nil {
					t.Fatal(e)
				}
				if _, e = s.Finish(ctx, 1, "call", false); e != nil {
					t.Fatal(e)
				}
			}
			final, _ := s.Record(ctx, 1, "call")
			if final.Settlement.Status != "settled" || m.commitCount["debit"] != 1 || m.balance != 10000000-amount {
				t.Fatal(final, m.commitCount, m.balance)
			}
		})
	}
}

func TestUnknownAndZeroRemainDistinctAndDoNotInventCharge(t *testing.T) {
	s, m := ledgerService(t)
	ctx := context.Background()
	b := testSettlement(t, testVersion(t, "per_token"), "missing")
	_, e := s.Begin(ctx, 1, "missing", "未知", b)
	if e != nil {
		t.Fatal(e)
	}
	missing := successFacts(b, "missing", 0, 0)
	missing.Facts = nil
	r, e := s.Observe(ctx, 1, "missing", missing)
	if e != nil || r.Settlement.Status != "review" || m.commitCount["debit"] != 0 {
		t.Fatal(r, e, m.commitCount)
	}
	zero := successFacts(b, "missing", 0, 0)
	r, e = s.Observe(ctx, 1, "missing", zero)
	if e != nil || r.Settlement.Result.TotalMicros != 0 || r.Settlement.Status != "settled" {
		t.Fatal(r, e)
	}
}
func TestAuthorizationKeepsFullActualAndRequiresUserDifference(t *testing.T) {
	s, m := ledgerService(t)
	ctx := context.Background()
	b := testSettlement(t, testVersion(t, "per_token"), "large")
	b.Quote.AuthorizedMicros = 300
	b.Quote.ReservedMicros = 300
	if _, e := s.Begin(ctx, 1, "large", "超授权", b); e != nil {
		t.Fatal(e)
	}
	actual := successFacts(b, "large", 400, 100)
	r, e := s.Observe(ctx, 1, "large", actual)
	if e != nil || r.Settlement.ReviewReason != "exceeds_authorization" || r.Settlement.Result.TotalMicros != 600 || m.commitCount["debit"] != 0 {
		t.Fatal(r, e, m.commitCount)
	}
	req := AuthorizeReq{Fingerprint: r.Fingerprint, AdditionalMicros: 300, IdempotencyKey: "explicit-user-approval"}
	r, e = s.Authorize(ctx, 1, "large", req)
	if e != nil || r.Settlement.Status != "settled" || r.Settlement.Quote.AuthorizedMicros != 300 || r.Settlement.Result.TotalMicros != 600 || m.balance != 9999400 {
		t.Fatal(r, e, m.balance)
	}
	if _, e = s.Authorize(ctx, 1, "large", req); e != nil {
		t.Fatal("same authorization replay", e)
	}
	req.AdditionalMicros = 301
	if _, e = s.Authorize(ctx, 1, "large", req); !errors.Is(e, ErrConflict) {
		t.Fatal("different approval reused key", e)
	}
	if _, e = s.Finish(ctx, 1, "large", true); e != nil {
		t.Fatal(e)
	}
	if _, e = s.Finish(ctx, 1, "large", true); e != nil {
		t.Fatal(e)
	}
	r, _ = s.Record(ctx, 1, "large")
	if r.Settlement.Status != "refunded" || m.balance != 10000000 || m.commitCount["refund"] != 2 {
		t.Fatal(r, m.balance, m.commitCount)
	}
}

type loseAcknowledgementRepo struct {
	Repository
	once bool
}

func (r *loseAcknowledgementRepo) cas(ctx context.Context, d document, expected int64) error {
	if !r.once {
		var v record
		_ = decode(d.Data, &v)
		for _, a := range v.Actions {
			if a.Kind == "debit" && a.Done {
				r.once = true
				return errors.New("模拟钱包已提交而计费确认写盘失败")
			}
		}
	}
	return r.Repository.cas(ctx, d, expected)
}
func TestCommitAcknowledgementFailureThenRefundRestoresExactlyOnce(t *testing.T) {
	s, m := ledgerService(t)
	ctx := context.Background()
	b := testSettlement(t, testVersion(t, "per_request"), "crash")
	if _, e := s.Begin(ctx, 1, "crash", "故障", b); e != nil {
		t.Fatal(e)
	}
	s.repo = &loseAcknowledgementRepo{Repository: s.repo}
	if _, e := s.Observe(ctx, 1, "crash", successFacts(b, "crash", 10, 20)); e == nil {
		t.Fatal("missing injected acknowledgement failure")
	}
	if m.commitCount["debit"] != 1 {
		t.Fatal(m.commitCount)
	}
	reloaded := &service{repo: s.repo, money: m, logger: s.logger}
	if _, e := reloaded.Finish(ctx, 1, "crash", true); e != nil {
		t.Fatal(e)
	}
	for range 3 {
		if _, e := reloaded.Finish(ctx, 1, "crash", true); e != nil {
			t.Fatal(e)
		}
	}
	r, _ := reloaded.Record(ctx, 1, "crash")
	if m.balance != 10000000 || m.commitCount["debit"] != 1 || m.commitCount["refund"] != 1 || r.Settlement.Status != "refunded" {
		t.Fatal(m.balance, m.commitCount, r)
	}
	late, e := reloaded.Observe(ctx, 1, "crash", successFacts(b, "crash", 10, 20))
	if e != nil || late.Settlement.Status != "refunded" || m.balance != 10000000 {
		t.Fatal("late receipt resurrected debit", late, e)
	}
}
func TestRecoveryOnlyReplaysLocalMoneyAndFreezesPrice(t *testing.T) {
	s, m := ledgerService(t)
	ctx := context.Background()
	b := testSettlement(t, testVersion(t, "per_request"), "resume")
	m.failBefore = "reserve"
	if _, e := s.Begin(ctx, 1, "resume", "恢复", b); e == nil {
		t.Fatal("missing reserve failure")
	}
	if e := s.Recover(ctx); e != nil {
		t.Fatal(e)
	}
	r, _ := s.Record(ctx, 1, "resume")
	if r.DispatchIntent || m.commitCount["reserve"] != 1 {
		t.Fatal("recovery dispatched upstream", r, m.commitCount)
	}
	if _, e := s.Begin(ctx, 1, "resume", "恢复", b); e != nil {
		t.Fatal(e)
	}
	b.Quote.Version.Items[0].RateMicros = 900000
	b.Quote.Version.ID = "new-price"
	if _, e := s.Begin(ctx, 1, "resume", "恢复", b); !errors.Is(e, ErrConflict) {
		t.Fatal("replaced frozen price", e)
	}
	if e := s.Recover(ctx); e != nil {
		t.Fatal(e)
	}
	r, _ = s.Record(ctx, 1, "resume")
	if r.Settlement.ReviewReason != "interrupted_after_dispatch" {
		t.Fatal(r)
	}
}

func TestConcurrentReceiptAndFinishCannotDoubleDebitOrRefund(t *testing.T) {
	s, m := ledgerService(t)
	ctx := context.Background()
	b := testSettlement(t, testVersion(t, "per_request"), "concurrent")
	if _, e := s.Begin(ctx, 1, "concurrent", "并发", b); e != nil {
		t.Fatal(e)
	}
	receipt := successFacts(b, "concurrent", 10, 20)
	if _, e := s.Observe(ctx, 1, "concurrent", receipt); e != nil {
		t.Fatal(e)
	}
	var wg sync.WaitGroup
	for range 24 {
		wg.Go(func() {
			_, e := s.Observe(ctx, 1, "concurrent", receipt)
			if e != nil {
				t.Error(e)
			}
		})
		wg.Go(func() {
			_, e := s.Finish(ctx, 1, "concurrent", true)
			if e != nil {
				t.Error(e)
			}
		})
	}
	wg.Wait()
	r, _ := s.Record(ctx, 1, "concurrent")
	if r.Settlement.Status != "refunded" || m.commitCount["debit"] != 1 || m.commitCount["refund"] != 1 || m.balance != 10000000 {
		t.Fatal(r, m.commitCount, m.balance)
	}
}
