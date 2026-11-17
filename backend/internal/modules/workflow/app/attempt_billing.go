package app

import (
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"fmt"
)

type attemptRecorder interface {
	RecordAttempt(context.Context, int64, rating.Attempt) error
}

func (s *service) recordBillingAttempt(ctx context.Context, attempt rating.Attempt) error {
	recorder, ok := s.retailPricing.(attemptRecorder)
	if !ok {
		return nil
	}
	user, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	if err := recorder.RecordAttempt(ctx, user.ID, attempt); err != nil {
		return fmt.Errorf("保存渠道尝试计费证据: %w", err)
	}
	return nil
}

func invocationFrom(ctx context.Context) string {
	if b, ok := ctx.Value(billingQuoteKey{}).(*rating.Settlement); ok && b != nil && b.InvocationID != "" {
		return b.InvocationID
	}
	if trace := usageFrom(ctx); trace != nil {
		return trace.r.ID
	}
	return rating.Operation(ctx)
}

func (s *service) newBillingAttempt(ctx context.Context, kind, model string, index int, target routeTarget) (rating.Attempt, error) {
	id := invocationFrom(ctx)
	if id == "" {
		id = "invocation_" + randHex(12)
	}
	op := rating.Operation(ctx)
	if op == "" {
		op = id
	}
	a := rating.Attempt{ID: fmt.Sprintf("%s:attempt:%d:%s", id, index, target.ID), OperationID: op, InvocationID: id, Channel: target.ID, Model: model, Status: "intent", Cost: &rating.Cost{Status: "unknown", Channel: target.ID, Model: model}}
	if s.retailPricing != nil {
		subject := "cost:" + kind + ":" + target.ID + ":" + model
		v, err := s.retailPricing.ResolveRetail(ctx, subject, rating.Version{Subject: subject, Kind: kind, Scope: "cost"}, nil)
		if err != nil {
			return a, err
		}
		if len(v.Items) > 0 {
			a.CostVersion = &v
		}
	}
	return a, nil
}

func finishAttemptCost(a *rating.Attempt, spec rating.Specification) {
	if a.Cost != nil && a.Cost.ActualMicros != nil {
		return
	}
	if a.CostVersion == nil {
		return
	}
	// 按配置成本规则与真实数量推算仍标为预计成本，不能冒充上游已结算回执。
	quantities, err := rating.Quantities(*a.CostVersion, a.Facts, a.ID)
	if err != nil {
		return
	}
	r, err := rating.Evaluate(rating.Evaluation{Version: *a.CostVersion, Specification: spec, Quantities: quantities})
	if err != nil || r.Status != "ready" {
		return
	}
	n := r.TotalMicros
	a.Cost = &rating.Cost{Status: "estimated", EstimatedMicros: &n, Channel: a.Channel, Model: a.Model, Result: &r}
}

func observeAttemptReceipt(a *rating.Attempt, u meter.Usage) {
	if u.Billing == nil {
		return
	}
	a.Facts = append([]rating.Fact{}, u.Billing.Facts...)
	if u.Billing.Cost != nil {
		copy := *u.Billing.Cost
		copy.Channel, copy.Model = a.Channel, a.Model
		a.Cost = &copy
	}
}
