package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"errors"
	"fmt"
)

// UsageSnapshot 是本人一次模型调用的使用记录摘要（只读）：编号、状态、时间、对话关联、用量与价格快照。
// 不含服务商名称、错误原文、事件日志或上游任务编号。
type UsageSnapshot struct {
	ID            string
	Status        string
	CreatedAt     string
	StartedAt     string
	FinishedAt    string
	WalletTracked bool
	Agent         *domain.AgentUsage
	Usage         *meter.Usage
	// RecomputedCost 按记录保存的价格快照与用量、用与结算相同的取整规则重算的金额（元）；
	// 缺少按 Token 计价的快照或用量时为空，表示无法核实。不使用当前价格。
	RecomputedCost string
}

// UsageSnapshots 只返回属于当前登录用户的记录；不存在或属于他人的编号直接略去。
// 单次最多 200 个编号，超出时报错而不是静默截断（调用方按批查询）。
func (m *Module) UsageSnapshots(ctx context.Context, ids []string) (map[string]UsageSnapshot, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	out := map[string]UsageSnapshot{}
	if m.svc.usage == nil || len(ids) == 0 {
		return out, nil
	}
	if len(ids) > 200 {
		return nil, fmt.Errorf("usage snapshots: %d ids exceed the 200 limit", len(ids))
	}
	for _, id := range ids {
		r, err := m.svc.usage.Get(ctx, id)
		if errors.Is(err, repository.ErrUsageNotFound) {
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("read usage %s: %w", id, err)
		}
		if r.UserID != u.ID {
			continue
		}
		snap := UsageSnapshot{ID: r.ID, Status: r.Status, CreatedAt: r.CreatedAt, StartedAt: r.StartedAt, FinishedAt: r.FinishedAt, WalletTracked: r.WalletTracked, Agent: r.Agent}
		if r.Usage != nil {
			usage := *r.Usage
			usage.TaskID = ""
			if usage.Billing != nil && usage.Billing.Quote != nil {
				b := usage.Billing
				if result, e := rating.EvaluateInvocationFacts(b.Quote.Version, b.Quote.Specification, b.Facts, b.OperationID, b.InvocationID, b.AttemptID, b.ExecutionStatus); e == nil && (result.Status == "ready" || result.Status == "exempt") {
					snap.RecomputedCost = rating.Yuan(result.TotalMicros)
				}
			}
			if usage.PricingMode == "per_token" && usage.InputTokens != nil && usage.OutputTokens != nil {
				price := modelPrice{Mode: "per_token", InputPrice: usage.InputPrice, OutputPrice: usage.OutputPrice}
				if receipt := price.Receipt(meter.Usage{InputTokens: usage.InputTokens, OutputTokens: usage.OutputTokens, Status: "succeeded"}); receipt.Settled {
					snap.RecomputedCost = receipt.ActualCost
				}
			}
			usage.Billing = rating.PublicSettlement(usage.Billing)
			usage.CostCurrency = ""
			snap.Usage = &usage
		}
		out[id] = snap
	}
	return out, nil
}
