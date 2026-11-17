package agent

import (
	"context"
	"fmt"
	"maps"
	"net/http"

	"backend/internal/pkg/rating"
	"backend/internal/pkg/response"
)

// BillingReader 是可选的只读能力（由组装层基于钱包与使用记录实现）：按使用记录编号读取当前用户的扣费状态
// 与使用记录摘要，以及钱包余额。没有该能力时诊断只返回对话自身的统计。
type BillingReader interface {
	CallBilling(ctx context.Context, usageIDs []string) (map[string]CallBillingDTO, error)
	WalletSummary(ctx context.Context) (WalletSummaryDTO, error)
}

// billingBatch 每次向钱包与使用记录查询的编号数；分批查询全部编号，不因数量上限漏掉后面的调用。
const billingBatch = 100

func callBillingAll(ctx context.Context, reader BillingReader, ids []string) (map[string]CallBillingDTO, error) {
	out := map[string]CallBillingDTO{}
	for start := 0; start < len(ids); start += billingBatch {
		part, err := reader.CallBilling(ctx, ids[start:min(start+billingBatch, len(ids))])
		if err != nil {
			return nil, err
		}
		maps.Copy(out, part)
	}
	return out, nil
}

// pendingRefs 合并对话级 PendingCalls 与消息中的未决调用，按使用记录编号去重（同一调用只处理一次，金额以 PendingCalls 为准）。
// 只包含带编号的网站模型调用；本人模型不经过网站钱包。
func pendingRefs(t ThreadDTO) (map[string]ModelCallDTO, []string) {
	refs, ids := map[string]ModelCallDTO{}, []string{}
	add := func(c ModelCallDTO, messageID string) {
		if !c.Pending || c.UsageID == "" || c.Source == "user" {
			return
		}
		if _, seen := refs[c.UsageID]; seen {
			return
		}
		if c.MessageID == "" {
			c.MessageID = messageID
		}
		refs[c.UsageID] = c
		ids = append(ids, c.UsageID)
	}
	for _, p := range t.PendingCalls {
		add(p, p.MessageID)
	}
	for _, m := range t.Messages {
		if m.ModelCall != nil {
			add(*m.ModelCall, m.ID)
		}
	}
	return refs, ids
}

// resolvedAmount 钱包已有结论时返回对话应记入的金额：已结算按实际金额，已退款或未扣费按 0。
// 仍待核对、无扣费记录、缺少实际金额时返回 false，保持原值。
func resolvedAmount(b CallBillingDTO) (int64, bool) {
	switch b.ChargeStatus {
	case "settled":
		if b.ActualMicros == nil {
			return 0, false
		}
		return *b.ActualMicros, true
	case "refunded", "not_billed":
		return 0, true
	}
	return 0, false
}

// refreshPending 按钱包当前状态更新对话中仍记为待核对的网站模型调用。未决引用独立于消息保存，
// 消息被裁剪后仍能更新；每个调用只换算一次，换算后从 PendingCalls 移除。读取失败、仍待核对或找不到记录时不改变任何值。
// 只修改 t 的副本字段（替换而非原地改写消息里的指针），调用方决定是否保存。返回是否有变化。
func (s *service) refreshPending(ctx context.Context, t *ThreadDTO) bool {
	reader, ok := s.engine.(BillingReader)
	if !ok {
		return false
	}
	refs, ids := pendingRefs(*t)
	if len(ids) == 0 {
		return false
	}
	states, err := callBillingAll(ctx, reader, ids)
	if err != nil {
		return false
	}
	resolved := map[string]int64{}
	for _, id := range ids {
		if next, ok := resolvedAmount(states[id]); ok {
			resolved[id] = next
		}
	}
	if len(resolved) == 0 {
		return false
	}
	messages := append([]MessageDTO(nil), t.Messages...)
	retained := map[string]bool{}
	for i := range messages {
		c := messages[i].ModelCall
		if c == nil || !c.Pending || c.Source == "user" {
			continue
		}
		if next, ok := resolved[c.UsageID]; ok {
			updated := *c
			updated.CostMicros, updated.Pending = next, false
			messages[i].ModelCall = &updated
			retained[c.UsageID] = true
		}
	}
	t.Messages = messages
	kept := []ModelCallDTO{}
	for _, p := range t.PendingCalls {
		if _, done := resolved[p.UsageID]; !done {
			kept = append(kept, p)
		}
	}
	t.PendingCalls = kept
	for _, id := range ids {
		next, ok := resolved[id]
		if !ok {
			continue
		}
		old := refs[id].CostMicros
		t.CostMicros += next - old
		t.PendingMicros -= old
		t.SettledMicros += next
		if !retained[id] {
			// 所在消息已裁剪：裁剪时计入的金额随之更新，供总额核对。
			t.TrimmedCostMicros += next - old
		}
	}
	if t.PendingMicros <= 0 && t.CostMicros == t.SettledMicros {
		t.PendingMicros, t.Pending = 0, false
	}
	return true
}

// Billing 只读诊断：逐次列出模型调用在对话中记入的金额与钱包、使用记录的当前状态，并标出不一致之处。
// 所在消息已裁剪、但仍待核对的调用也列出；只读取当前用户自己的对话、使用记录与钱包；
// 不包含 Key、提示词、对话正文、续轮状态或签名地址。
func (s *service) Billing(ctx context.Context, id string) (ThreadBillingDTO, error) {
	ctx = selfContext(ctx)
	uid, err := userID(ctx, false)
	if err != nil {
		return ThreadBillingDTO{}, err
	}
	s.mu.Lock()
	t, err := s.get(ctx, uid, id)
	s.mu.Unlock()
	if err != nil {
		return ThreadBillingDTO{}, err
	}
	out := ThreadBillingDTO{ThreadID: t.ID, Calls: []ThreadCallDTO{}, Issues: []string{}, TrimmedCalls: t.TrimmedCalls}
	out.Recorded.CostMicros, out.Recorded.SettledMicros, out.Recorded.PendingMicros = t.CostMicros, t.SettledMicros, t.PendingMicros
	out.Recorded.UnsplitMicros = t.CostMicros - t.SettledMicros - t.PendingMicros
	out.Recorded.TrimmedMicros = t.TrimmedCostMicros
	turn := 0
	ids := []string{}
	listed := map[string]bool{}
	var trackedMicros int64
	for _, m := range t.Messages {
		switch {
		case m.Role == "user":
			turn++
		case m.Role == "assistant" && m.ModelCall == nil:
			out.UntrackedCalls++
		case m.Role == "assistant":
			c := m.ModelCall
			out.Calls = append(out.Calls, ThreadCallDTO{MessageID: m.ID, Turn: turn, Round: c.Round, At: c.At, Model: c.Model, Source: c.Source, UsageID: c.UsageID, RecordedMicros: c.CostMicros, RecordedPending: c.Pending})
			trackedMicros += c.CostMicros
			if c.UsageID != "" {
				ids = append(ids, c.UsageID)
				listed[c.UsageID] = true
			}
		}
	}
	// 所在消息已被裁剪、仍待核对的调用：保留了编号，同样逐条核对。
	refs, refIDs := pendingRefs(t)
	var linkedPending int64
	for _, rid := range refIDs {
		c := refs[rid]
		linkedPending += c.CostMicros
		if listed[rid] {
			continue
		}
		out.Calls = append(out.Calls, ThreadCallDTO{MessageID: c.MessageID, Round: c.Round, At: c.At, Model: c.Model, Source: c.Source, UsageID: c.UsageID, RecordedMicros: c.CostMicros, RecordedPending: true, Trimmed: true})
		ids = append(ids, rid)
	}
	if unlinked := t.PendingMicros - linkedPending; unlinked > 0 {
		out.Recorded.UnlinkedPendingMicros = unlinked
		out.Issues = append(out.Issues, "有一部分待核对金额没有调用编号（早期记录），无法自动核实，保持原值")
	}
	reader, ok := s.engine.(BillingReader)
	if !ok {
		out.Issues = append(out.Issues, "当前服务未提供钱包与使用记录查询，只显示对话统计")
		return out, nil
	}
	if summary, err := reader.WalletSummary(ctx); err == nil {
		out.Wallet = &summary
	}
	states, err := callBillingAll(ctx, reader, ids)
	if err != nil {
		return ThreadBillingDTO{}, fmt.Errorf("read call billing: %w", err)
	}
	for i := range out.Calls {
		c := &out.Calls[i]
		if c.UsageID == "" {
			c.Issues = append(c.Issues, "这次调用没有使用记录编号，无法与钱包核对")
			continue
		}
		b, found := states[c.UsageID]
		if !found {
			c.Issues = append(c.Issues, "找不到对应的使用记录")
			continue
		}
		b.Billing = rating.PublicSettlement(b.Billing)
		c.Billing = &b
		c.Issues = callIssues(*c, b)
	}
	if out.UntrackedCalls > 0 {
		out.Issues = append(out.Issues, fmt.Sprintf("有 %d 条早期回答没有调用编号，只能核对对话总额", out.UntrackedCalls))
	}
	if t.TrimmedCalls > 0 || t.TrimmedUntracked > 0 {
		out.Issues = append(out.Issues, fmt.Sprintf("有 %d 条较早的消息已按 200 条上限裁剪（其中 %d 次调用带编号），已结算的只计入总额核对，仍待核对的单独列出", t.TrimmedCalls+t.TrimmedUntracked, t.TrimmedCalls))
	}
	trimUncounted := t.Summary != "" && !t.TrimCounted
	if trimUncounted {
		out.Issues = append(out.Issues, "部分早期消息在记录裁剪统计之前已被裁剪，无法列全历史调用，也无法逐笔核对对话总额（这不表示账务不一致）")
	}
	if out.Recorded.UnsplitMicros != 0 {
		out.Issues = append(out.Issues, "对话中有拆分“已结算 / 待核对”之前产生的历史费用，无法逐笔区分")
	}
	// 只有全部调用都有记录时才比对总额：保留的消息 + 已裁剪消息的记入金额应等于对话总额。
	if out.UntrackedCalls == 0 && t.TrimmedUntracked == 0 && !trimUncounted && out.Recorded.UnsplitMicros == 0 && out.Recorded.UnlinkedPendingMicros == 0 {
		expected := trackedMicros + t.TrimmedCostMicros
		if expected != t.CostMicros {
			out.Issues = append(out.Issues, "对话总额与逐次调用记入金额之和不一致")
		}
	}
	return out, nil
}

// callIssues 比较一次调用在对话中记入的金额与钱包当前状态。
func callIssues(c ThreadCallDTO, b CallBillingDTO) []string {
	issues := []string{}
	if c.Source == "user" {
		if b.ChargeStatus != "none" {
			issues = append(issues, "本人模型调用出现了网站扣费记录")
		}
		return issues
	}
	if b.ChargeStatus == "none" {
		if c.RecordedMicros != 0 {
			issues = append(issues, "对话记入了费用，但钱包没有对应扣费")
		}
		return issues
	}
	switch b.ChargeStatus {
	case "pending":
		if !c.RecordedPending {
			issues = append(issues, "钱包仍为待核对，对话却记为已结算")
		}
	case "settled":
		if c.RecordedPending {
			issues = append(issues, "钱包已结算，对话仍记为待核对（重新打开对话或继续发送时更新）")
		} else if b.ActualMicros != nil && *b.ActualMicros != c.RecordedMicros {
			issues = append(issues, "对话记入金额与钱包结算金额不一致")
		}
	case "refunded", "not_billed":
		if c.RecordedMicros != 0 {
			issues = append(issues, "钱包已退款或未扣费，对话仍记入了金额（重新打开对话或继续发送时更新）")
		}
	}
	if b.ChargeStatus == "settled" && b.ActualMicros != nil && b.RecomputedMicros != nil && *b.ActualMicros != *b.RecomputedMicros {
		issues = append(issues, "按使用记录中的用量与价格快照重算的金额与结算金额不一致")
	}
	if b.ChargeStatus == "settled" && b.ActualMicros != nil && b.QuoteMicros != nil && *b.ActualMicros > *b.QuoteMicros {
		issues = append(issues, "结算金额超过了预留报价")
	}
	return issues
}

func (h *handler) billing(w http.ResponseWriter, r *http.Request) {
	out, err := h.s.Billing(r.Context(), r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, out)
}
