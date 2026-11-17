package app

import (
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"fmt"
)

type ownedText struct {
	s        *service
	provider AIProvider
	ref      string
}

func (p ownedText) Name() string { return p.provider.Name() }
func (p ownedText) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	return p.provider.Generate(p.s.personalTextContext(ctx, p.ref, p.provider), instruction, input)
}
func (p ownedText) GenerateWithImages(ctx context.Context, instruction, input string, images []imageInput) (string, int, error) {
	v, ok := p.provider.(visionCapable)
	if !ok {
		return "", 0, fmt.Errorf("此模型不支持图片输入")
	}
	return v.GenerateWithImages(p.s.personalTextContext(ctx, p.ref, p.provider), instruction, input, images)
}

// 本人渠道只记录规范化用量与个人参考估算，绝不调用钱包。
func (s *service) personalTextContext(ctx context.Context, ref string, provider AIProvider) context.Context {
	_, err := workflowUser(ctx)
	if err != nil {
		return ctx
	}
	reference, _ := s.personalReference(ctx, ref)
	id := "owned_" + randHex(12)
	if trace := usageFrom(ctx); trace != nil {
		id = trace.r.ID
	}
	op := rating.Operation(ctx)
	if op == "" {
		op = id
	}
	parent := ctx
	if p, ok := provider.(interface{ Endpoint() textEndpoint }); ok {
		execution := p.Endpoint().ExecutionSettings
		if execution.MaxOutputTokens > 0 {
			settings := ai.DefaultOutputTokenSettingsFor(ai.ResolveProtocol(p.Endpoint()), execution.MaxOutputTokens)
			settings.MaxTokens = execution.MaxOutputTokens
			if execution.OutputTokenParameter != "" {
				settings.Parameter = execution.OutputTokenParameter
			}
			ctx = ai.WithOutputTokenSettings(ctx, settings)
		}
	}
	return meter.WithObserver(ctx, func(u meter.Usage) error {
		u.Billing = &rating.Settlement{OperationID: op, InvocationID: id, AttemptID: id + ":upstream", Payer: "user_owned", Purpose: "user", ExecutionStatus: u.Status, Status: "exempt", Eligibility: "exempt"}
		if reference != nil {
			price := modelPrice{Plan: reference}
			u = price.Receipt(u)
			if result := u.Billing.Result; result != nil && result.Status == "ready" {
				n := result.TotalMicros
				u.Billing.Cost = &rating.Cost{Status: "estimated", EstimatedMicros: &n, Result: result}
			}
		}
		u.ActualCost, u.EstimatedCost, u.Settled = "0", "", true
		u.Billing.Status, u.Billing.Eligibility = "exempt", "user_owned"
		return meter.Observe(parent, u)
	})
}
