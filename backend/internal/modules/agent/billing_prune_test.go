package agent

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

// countingRepo 统计写入次数，用于确认读取对话时只换算显示、不写存储。
type countingRepo struct {
	Repository
	writes int
}

func (r *countingRepo) write(ctx context.Context, uid int64, state userThreads) error {
	r.writes++
	return r.Repository.write(ctx, uid, state)
}

// readerSpy 记录每次查询的编号与查询者，可模拟读取失败。
type readerSpy struct {
	*billingEngine
	batches [][]string
	users   []int64
	fail    bool
}

func (r *readerSpy) CallBilling(ctx context.Context, ids []string) (map[string]CallBillingDTO, error) {
	u, _ := ctxutil.CurrentUser(ctx)
	r.users = append(r.users, u.ID)
	r.batches = append(r.batches, append([]string(nil), ids...))
	if r.fail {
		return nil, errors.New("wallet unavailable")
	}
	return r.billingEngine.CallBilling(ctx, ids)
}

// prunedFixture：一条待核对的网站模型调用（记入 1,000,000 微元）之后又有 200 条消息，保存时该调用所在消息被裁剪。
func prunedFixture(t *testing.T, source string) (*service, *readerSpy, *countingRepo, context.Context, ThreadDTO) {
	t.Helper()
	s, engine, ctx, thread := billingFixture(t)
	spy := &readerSpy{billingEngine: engine}
	s.engine = spy
	repo := &countingRepo{Repository: s.repo}
	s.repo = repo
	thread.CostMicros, thread.PendingMicros, thread.Pending = 1000000, 1000000, true
	thread.Messages = []MessageDTO{
		{ID: "u0", Role: "user", Content: "第一问正文", CreatedAt: time.Now()},
		{ID: "pending-msg", Role: "assistant", Content: "被裁剪的回答正文", Status: "interrupted", CreatedAt: time.Now(), ModelCall: &ModelCallDTO{UsageID: "usage-pruned", Model: "test", Source: source, Round: 1, CostMicros: 1000000, Pending: true}},
	}
	for i := 0; i < 200; i++ {
		thread.Messages = append(thread.Messages, MessageDTO{ID: fmt.Sprintf("later-%d", i), Role: "user", Content: "之后的提问", CreatedAt: time.Now()})
	}
	s.mu.Lock()
	err := s.put(ctx, 1, thread)
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	stored := storedThread(t, s, ctx, thread.ID)
	if len(stored.Messages) != 200 {
		t.Fatalf("保持 200 条消息上限：%d", len(stored.Messages))
	}
	for _, m := range stored.Messages {
		if m.ID == "pending-msg" {
			t.Fatal("待核对调用所在消息应已被裁剪")
		}
	}
	return s, spy, repo, ctx, stored
}

func storedThread(t *testing.T, s *service, ctx context.Context, id string) ThreadDTO {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	out, err := s.get(ctx, 1, id)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// 修复前：消息裁剪后未决编号随消息消失，钱包结算后对话仍为 1,000,000 待核对。
// 修复后：裁剪时编号转存到 PendingCalls（不保留正文），读取按钱包换算显示且不写入，下次发送前保存并按新金额判断上限。
func TestPendingCallSurvivesPruningAndFollowsWallet(t *testing.T) {
	for _, tc := range []struct {
		name   string
		state  CallBillingDTO
		amount int64
	}{
		{"结算 300 微元", CallBillingDTO{ChargeStatus: "settled", ActualMicros: micro(300)}, 300},
		{"退款", CallBillingDTO{ChargeStatus: "refunded", RefundedMicros: micro(1000000)}, 0},
		{"未扣费", CallBillingDTO{ChargeStatus: "not_billed"}, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, spy, repo, ctx, stored := prunedFixture(t, "site")
			if len(stored.PendingCalls) != 1 || stored.PendingCalls[0].UsageID != "usage-pruned" || stored.PendingCalls[0].MessageID != "pending-msg" || stored.TrimmedCalls != 1 || stored.TrimmedCostMicros != 1000000 || !stored.TrimCounted {
				t.Fatalf("裁剪时转存未决引用与统计：%+v", stored.PendingCalls)
			}
			if strings.Contains(fmt.Sprint(stored.PendingCalls), "被裁剪的回答正文") {
				t.Fatal("不得保留被裁剪的正文")
			}
			spy.states["usage-pruned"] = tc.state
			writes := repo.writes
			for i := 0; i < 3; i++ {
				view, err := s.Get(ctx, stored.ID)
				if err != nil {
					t.Fatal(err)
				}
				if view.CostMicros != tc.amount || view.PendingMicros != 0 || view.SettledMicros != tc.amount || view.Pending || len(view.PendingCalls) != 0 {
					t.Fatalf("第 %d 次读取：cost=%d pending=%d settled=%d", i+1, view.CostMicros, view.PendingMicros, view.SettledMicros)
				}
			}
			if repo.writes != writes {
				t.Fatal("读取不得写入存储")
			}
			if again := storedThread(t, s, ctx, stored.ID); again.CostMicros != 1000000 || len(again.PendingCalls) != 1 {
				t.Fatal("读取后保存值不变，等下次发送再保存")
			}
			// 下次发送：先更新并保存，再按更新后的金额判断上限（原 1,000,000 已到默认上限，更新后可以继续）。
			spy.next = []chat.Result{{Message: chat.Message{Role: "assistant", Content: "新回答"}, CostMicros: 40, UsageID: "usage-new"}}
			if err := s.Run(ctx, stored.ID, sendReq(), func(EventDTO) {}); err != nil {
				t.Fatal("更新后应可继续发送", err)
			}
			saved := storedThread(t, s, ctx, stored.ID)
			if saved.CostMicros != tc.amount+40 || saved.SettledMicros != tc.amount+40 || saved.PendingMicros != 0 || len(saved.PendingCalls) != 0 || saved.TrimmedCostMicros != tc.amount {
				t.Fatalf("发送后保存：%+v", saved)
			}
			// 再次发送不会重复换算。
			spy.next = []chat.Result{{Message: chat.Message{Role: "assistant", Content: "再答"}, CostMicros: 5, UsageID: "usage-next"}}
			if err := s.Run(ctx, stored.ID, sendReq(), func(EventDTO) {}); err != nil {
				t.Fatal(err)
			}
			if saved = storedThread(t, s, ctx, stored.ID); saved.CostMicros != tc.amount+45 || saved.PendingMicros != 0 {
				t.Fatalf("重复发送不得重复减去：%+v", saved.CostMicros)
			}
			// 裁剪后诊断：总额 = 保留消息记入 + 已裁剪记入，不误报不一致；不含正文。
			out, err := s.Billing(ctx, stored.ID)
			if err != nil {
				t.Fatal(err)
			}
			joined := strings.Join(out.Issues, "；")
			if strings.Contains(joined, "不一致") || out.TrimmedCalls != 1 || out.Recorded.TrimmedMicros != tc.amount {
				t.Fatalf("裁剪后诊断：%v %+v", out.Issues, out.Recorded)
			}
			if !strings.Contains(joined, "已按 200 条上限裁剪") {
				t.Fatal("应说明消息已裁剪", out.Issues)
			}
		})
	}
}

// 钱包仍待核对、读取失败或找不到记录：保持原值，不清零；PendingCalls 保留。
func TestPrunedPendingKeptWhenWalletUndecided(t *testing.T) {
	for _, tc := range []struct {
		name  string
		setup func(*readerSpy)
	}{
		{"仍待核对", func(r *readerSpy) {
			r.states["usage-pruned"] = CallBillingDTO{ChargeStatus: "pending", QuoteMicros: micro(1000000)}
		}},
		{"读取失败", func(r *readerSpy) { r.fail = true }},
		{"找不到记录", func(*readerSpy) {}},
		{"已结算但缺少实际金额", func(r *readerSpy) { r.states["usage-pruned"] = CallBillingDTO{ChargeStatus: "settled"} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, spy, _, ctx, stored := prunedFixture(t, "site")
			tc.setup(spy)
			view, err := s.Get(ctx, stored.ID)
			if err != nil {
				t.Fatal(err)
			}
			if view.CostMicros != 1000000 || view.PendingMicros != 1000000 || len(view.PendingCalls) != 1 {
				t.Fatalf("应保持原值：%+v", view.CostMicros)
			}
			if err = s.Run(ctx, stored.ID, sendReq(), func(EventDTO) {}); !errors.Is(err, ErrLimit) {
				t.Fatal("仍按原待核对金额判断上限", err)
			}
		})
	}
}

// 同一调用同时出现在消息与 PendingCalls 中只换算一次；查询使用对话所有者身份；本人模型不查询钱包。
func TestPendingRefsDeduplicatedAndScoped(t *testing.T) {
	s, engine, ctx, thread := billingFixture(t)
	spy := &readerSpy{billingEngine: engine}
	s.engine = spy
	call := ModelCallDTO{UsageID: "usage-dup", Model: "test", Source: "site", Round: 1, CostMicros: 500, Pending: true}
	ref := call
	ref.MessageID = "a1"
	thread.CostMicros, thread.PendingMicros, thread.Pending = 500, 500, true
	thread.PendingCalls = []ModelCallDTO{ref}
	thread.Messages = []MessageDTO{{ID: "u1", Role: "user", Content: "问"}, {ID: "a1", Role: "assistant", Content: "答", ModelCall: &call},
		{ID: "a2", Role: "assistant", Content: "本人模型回答", ModelCall: &ModelCallDTO{UsageID: "usage-personal", Model: "user:mine", Source: "user", Pending: true}}}
	s.mu.Lock()
	_ = s.put(ctx, 1, thread)
	s.mu.Unlock()
	spy.states["usage-dup"] = CallBillingDTO{ChargeStatus: "settled", ActualMicros: micro(200)}
	view, err := s.Get(ctx, thread.ID)
	if err != nil {
		t.Fatal(err)
	}
	if view.CostMicros != 200 || view.PendingMicros != 0 || view.SettledMicros != 200 {
		t.Fatalf("重复引用只换算一次：%+v", view.CostMicros)
	}
	for _, m := range view.Messages {
		if m.ID == "a1" && (m.ModelCall.Pending || m.ModelCall.CostMicros != 200) {
			t.Fatal("消息中的调用同步更新", m.ModelCall)
		}
	}
	for _, batch := range spy.batches {
		for _, id := range batch {
			if id == "usage-personal" {
				t.Fatal("本人模型调用不查询网站钱包")
			}
		}
	}
	for _, uid := range spy.users {
		if uid != 1 {
			t.Fatal("只用对话所有者身份查询", spy.users)
		}
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	if _, err = s.Get(other, thread.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("其他用户读不到对话", err)
	}
	if _, err = s.Billing(other, thread.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("其他用户读不到费用诊断", err)
	}
}

// 未决编号超过单次查询数量时分批查询，全部更新，不只处理前一批。
func TestPendingRefsQueriedInBatches(t *testing.T) {
	s, engine, ctx, thread := billingFixture(t)
	spy := &readerSpy{billingEngine: engine}
	s.engine = spy
	for i := 0; i < 250; i++ {
		id := fmt.Sprintf("usage-%03d", i)
		thread.PendingCalls = append(thread.PendingCalls, ModelCallDTO{UsageID: id, Model: "test", Source: "site", CostMicros: 10, Pending: true, MessageID: "m" + id})
		spy.states[id] = CallBillingDTO{ChargeStatus: "settled", ActualMicros: micro(4)}
	}
	thread.CostMicros, thread.PendingMicros, thread.Pending = 2500, 2500, true
	s.mu.Lock()
	_ = s.put(ctx, 1, thread)
	s.mu.Unlock()
	view, err := s.Get(ctx, thread.ID)
	if err != nil {
		t.Fatal(err)
	}
	if view.CostMicros != 1000 || view.PendingMicros != 0 || len(view.PendingCalls) != 0 {
		t.Fatalf("250 个编号应全部更新：cost=%d pending=%d left=%d", view.CostMicros, view.PendingMicros, len(view.PendingCalls))
	}
	if len(spy.batches) != 3 {
		t.Fatalf("分 3 批查询：%d", len(spy.batches))
	}
	for _, batch := range spy.batches {
		if len(batch) > billingBatch {
			t.Fatal("单批不超过上限", len(batch))
		}
	}
}

// 旧数据：首次裁剪发生在记录统计之前（只有 Summary），以及没有调用编号的待核对金额。
// 诊断明确说明无法列全、无法自动核实，不误报不一致；刷新不清零这部分金额。
func TestLegacyPrunedThreadMarkedUnverifiable(t *testing.T) {
	s, _, ctx, thread := billingFixture(t)
	thread.Summary = "\nuser: 很早的问题"
	thread.CostMicros, thread.SettledMicros, thread.PendingMicros, thread.Pending = 900, 400, 500, true
	thread.Messages = []MessageDTO{{ID: "u1", Role: "user", Content: "问"}, {ID: "a1", Role: "assistant", Content: "答", ModelCall: &ModelCallDTO{UsageID: "usage-kept", Source: "site", CostMicros: 100}}}
	s.mu.Lock()
	_ = s.put(ctx, 1, thread)
	s.mu.Unlock()
	view, _ := s.Get(ctx, thread.ID)
	if view.PendingMicros != 500 || view.CostMicros != 900 {
		t.Fatal("没有编号的待核对金额不得被清除", view.PendingMicros)
	}
	out, err := s.Billing(ctx, thread.ID)
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(out.Issues, "；")
	if strings.Contains(joined, "对话总额与逐次调用记入金额之和不一致") {
		t.Fatal("无法列全时不应判定为不一致", out.Issues)
	}
	if !strings.Contains(joined, "无法列全历史调用") || !strings.Contains(joined, "无法自动核实") || out.Recorded.UnlinkedPendingMicros != 500 {
		t.Fatal("应明确说明限制", out.Issues, out.Recorded)
	}
}
