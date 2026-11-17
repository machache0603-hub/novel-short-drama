package agent

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// billingEngine 在 fakeEngine 之上模拟钱包与使用记录的当前状态（只读），对应组装层的 BillingReader。
type billingEngine struct {
	*fakeEngine
	states map[string]CallBillingDTO
	traces []chat.Trace
	next   []chat.Result
}

func (e *billingEngine) Stream(ctx context.Context, ref string, r chat.Request, budget int64, emit func(chat.Event)) (chat.Result, error) {
	if trace, ok := chat.TraceFrom(ctx); ok {
		e.traces = append(e.traces, trace)
	}
	out := e.next[0]
	e.next = e.next[1:]
	return out, nil
}
func (e *billingEngine) CallBilling(_ context.Context, ids []string) (map[string]CallBillingDTO, error) {
	out := map[string]CallBillingDTO{}
	for _, id := range ids {
		if v, ok := e.states[id]; ok {
			out[id] = v
		}
	}
	return out, nil
}
func (e *billingEngine) WalletSummary(context.Context) (WalletSummaryDTO, error) {
	return WalletSummaryDTO{Balance: "9.000000", Available: "8.999500", Held: "0.000500"}, nil
}

func micro(v int64) *int64 { return &v }

func billingFixture(t *testing.T) (*service, *billingEngine, context.Context, ThreadDTO) {
	t.Helper()
	engine := &billingEngine{fakeEngine: &fakeEngine{}, states: map[string]CallBillingDTO{}}
	module, err := New(t.TempDir(), nil, engine)
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	thread, err := module.svc.Create(ctx, CreateReq{})
	if err != nil {
		t.Fatal(err)
	}
	return module.svc, engine, ctx, thread
}

// 复现：发送后超时等情况按报价保留待核对；之后钱包核对为退款或按实际金额结算时，
// 对话里的“待核对”和费用上限计数原先一直不变（只在新增调用时累加）。修复后读取对话即按钱包当前状态显示，
// 下次发送前更新并保存，费用上限按更新后的金额判断。钱包本身不被改动。
func TestStalePendingFollowsWalletAfterReview(t *testing.T) {
	s, engine, ctx, thread := billingFixture(t)
	settings := defaultSettings()
	engine.next = []chat.Result{
		{Message: chat.Message{Role: "assistant", Content: "第一问"}, CostMicros: settings.CostLimitMicros, Pending: true, UsageID: "u-pending"},
	}
	if err := s.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}); err != nil {
		t.Fatal(err)
	}
	if len(engine.traces) != 1 || engine.traces[0].ThreadID != thread.ID || engine.traces[0].Round != 1 || engine.traces[0].MessageID == "" {
		t.Fatalf("使用记录关联：%+v", engine.traces)
	}
	saved, _ := s.Get(ctx, thread.ID)
	if saved.PendingMicros != settings.CostLimitMicros || saved.CostMicros != settings.CostLimitMicros {
		t.Fatalf("报价保留为待核对：%+v", saved)
	}
	// 钱包仍待核对时达到上限，网站模型不能继续。
	engine.states["u-pending"] = CallBillingDTO{ChargeStatus: "pending", QuoteMicros: micro(settings.CostLimitMicros)}
	if err := s.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}); !errors.Is(err, ErrLimit) {
		t.Fatal("pending quote still counts toward the limit", err)
	}
	// 管理员核对后按实际 300 微元结算：读取即显示已结算，费用上限按实际金额判断，可以继续发送。
	engine.states["u-pending"] = CallBillingDTO{ChargeStatus: "settled", ActualMicros: micro(300), QuoteMicros: micro(settings.CostLimitMicros)}
	view, _ := s.Get(ctx, thread.ID)
	if view.CostMicros != 300 || view.SettledMicros != 300 || view.PendingMicros != 0 || view.Pending {
		t.Fatalf("读取时按钱包显示：%+v", view)
	}
	s.mu.Lock()
	stored, _ := s.get(ctx, 1, thread.ID)
	s.mu.Unlock()
	if stored.PendingMicros != settings.CostLimitMicros {
		t.Fatal("读取不写入，保存值要等下次发送")
	}
	engine.next = []chat.Result{{Message: chat.Message{Role: "assistant", Content: "第二问"}, CostMicros: 40, UsageID: "u-second"}}
	if err := s.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}); err != nil {
		t.Fatal("核对后应可继续发送", err)
	}
	s.mu.Lock()
	stored, _ = s.get(ctx, 1, thread.ID)
	s.mu.Unlock()
	if stored.CostMicros != 340 || stored.SettledMicros != 340 || stored.PendingMicros != 0 || stored.Pending {
		t.Fatalf("发送时保存更新后的金额：%+v", stored)
	}
	// 退款：待核对按 0 计。
	engine.next = []chat.Result{{Message: chat.Message{Role: "assistant", Content: "第三问"}, CostMicros: 70, Pending: true, UsageID: "u-refund"}}
	if err := s.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}); err != nil {
		t.Fatal(err)
	}
	engine.states["u-refund"] = CallBillingDTO{ChargeStatus: "refunded", RefundedMicros: micro(0)}
	if view, _ = s.Get(ctx, thread.ID); view.CostMicros != 340 || view.PendingMicros != 0 {
		t.Fatalf("退款后不再计入：%+v", view)
	}
}

// 诊断：逐次列出调用、轮次与钱包状态，标出不一致；本人模型、旧消息与历史未拆分费用分别说明；
// 只读当前用户自己的对话；不含提示词或正文。
func TestThreadBillingDiagnostics(t *testing.T) {
	s, engine, ctx, thread := billingFixture(t)
	engine.next = []chat.Result{
		{Message: chat.Message{Role: "assistant", Calls: []chat.Call{{ID: "c1", Name: "docs.search", Arguments: json.RawMessage(`{"query":"x"}`)}}}, CostMicros: 120, UsageID: "u-tool"},
		{Message: chat.Message{Role: "assistant", Content: "工具后回答"}, CostMicros: 80, Pending: true, UsageID: "u-answer"},
	}
	runWithToolResults(s, ctx, thread.ID)
	engine.states["u-tool"] = CallBillingDTO{ChargeStatus: "settled", ActualMicros: micro(100), QuoteMicros: micro(500), RecomputedMicros: micro(100), RecordFound: true, InputTokens: intPtr(40), OutputTokens: intPtr(30), Protocol: "messages", CacheReadTokens: intPtr(20)}
	engine.states["u-answer"] = CallBillingDTO{ChargeStatus: "settled", ActualMicros: micro(80), QuoteMicros: micro(500), RecomputedMicros: micro(81), RecordFound: true}
	// 一条旧版本的回答（没有调用编号）与拆分前的历史费用。
	s.mu.Lock()
	stored, _ := s.get(ctx, 1, thread.ID)
	stored.Messages = append([]MessageDTO{{ID: "legacy", Role: "assistant", Content: "旧回答", CreatedAt: time.Now()}}, stored.Messages...)
	stored.CostMicros += 5
	_ = s.put(ctx, 1, stored)
	s.mu.Unlock()

	out, err := s.Billing(ctx, thread.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(out.Calls) != 2 || out.Calls[0].Turn != 1 || out.Calls[0].Round != 1 || out.Calls[1].Round != 2 || out.UntrackedCalls != 1 || out.Recorded.UnsplitMicros != 5 {
		t.Fatalf("calls %+v", out)
	}
	if out.Wallet == nil || out.Wallet.Held != "0.000500" {
		t.Fatal("wallet summary", out.Wallet)
	}
	joined := func(items []string) string { return strings.Join(items, "；") }
	if !strings.Contains(joined(out.Calls[0].Issues), "对话记入金额与钱包结算金额不一致") {
		t.Fatalf("记入 120、钱包结算 100：%v", out.Calls[0].Issues)
	}
	if !strings.Contains(joined(out.Calls[1].Issues), "钱包已结算，对话仍记为待核对") || !strings.Contains(joined(out.Calls[1].Issues), "重算的金额与结算金额不一致") {
		t.Fatalf("pending vs settled and recompute mismatch: %v", out.Calls[1].Issues)
	}
	if !strings.Contains(joined(out.Issues), "1 条早期回答没有调用编号") || !strings.Contains(joined(out.Issues), "拆分") {
		t.Fatalf("thread issues %v", out.Issues)
	}
	raw, _ := json.Marshal(out)
	if strings.Contains(string(raw), "工具后回答") || strings.Contains(string(raw), "query") {
		t.Fatal("诊断不得包含正文或工具参数", string(raw))
	}
	// 他人的对话：不存在。
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	if _, err = s.Billing(other, thread.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("other user's thread must not be readable", err)
	}
}

// 本人模型调用出现网站扣费、或网站调用缺少扣费时都标为问题。
func TestCallIssuesForSourceMismatch(t *testing.T) {
	if issues := callIssues(ThreadCallDTO{Source: "user"}, CallBillingDTO{ChargeStatus: "settled"}); len(issues) != 1 || !strings.Contains(issues[0], "本人模型") {
		t.Fatal(issues)
	}
	if issues := callIssues(ThreadCallDTO{Source: "user"}, CallBillingDTO{ChargeStatus: "none"}); len(issues) != 0 {
		t.Fatal(issues)
	}
	if issues := callIssues(ThreadCallDTO{Source: "site", RecordedMicros: 9}, CallBillingDTO{ChargeStatus: "none"}); len(issues) != 1 || !strings.Contains(issues[0], "钱包没有对应扣费") {
		t.Fatal(issues)
	}
	if issues := callIssues(ThreadCallDTO{Source: "site", RecordedMicros: 9}, CallBillingDTO{ChargeStatus: "settled", ActualMicros: micro(600), QuoteMicros: micro(500)}); !strings.Contains(strings.Join(issues, ""), "超过了预留报价") {
		t.Fatal(issues)
	}
}

func intPtr(v int) *int { return &v }

// runWithToolResults 经 HTTP 处理器发送一轮，并在收到工具调用事件时立即回传工具结果（与浏览器行为一致）。
func runWithToolResults(s *service, ctx context.Context, id string) {
	raw, _ := json.Marshal(sendReq())
	r := httptest.NewRequest("POST", "/api/agent/threads/"+id+"/messages", bytes.NewReader(raw)).WithContext(ctx)
	r.SetPathValue("id", id)
	(&handler{s: s}).send(&toolResultWriter{ResponseRecorder: httptest.NewRecorder(), s: s, ctx: ctx, thread: id}, r)
}
