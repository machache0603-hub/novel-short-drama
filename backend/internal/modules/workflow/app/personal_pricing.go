package app

import (
	"context"
	"fmt"
	"strings"

	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
)

type personalReferenceSource interface {
	ResolvePersonalReference(context.Context, string) (*rating.Version, error)
}

// BillingPersonalOfferings 只列当前所有者的私有模型身份；不恢复已隐藏的视频选择入口。
func (m *Module) BillingPersonalOfferings(ctx context.Context) ([]rating.Offering, error) {
	user, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	out := []rating.Offering{}
	appendModel := func(ref, id, title, kind, model, protocol string) {
		metrics := billingTargetMetrics(kind, model, routeTarget{Protocol: protocol})
		o := rating.Offering{Subject: fmt.Sprintf("personal:%d:%s", user.ID, id), Scope: "personal_reference", Kind: kind, Model: ref, Title: title, Metrics: metrics, Candidates: []rating.Candidate{{ID: ref, Model: model, Metrics: metrics, Active: true}}}
		domains := o
		domains.Model = model
		mergeBillingDomains(&domains, routeTarget{Protocol: protocol})
		o.Domains = domains.Domains
		out = append(out, o)
	}
	if m.svc.models != nil {
		for _, model := range m.svc.models.List(user.ID) {
			if model.Source == "user" {
				appendModel(model.Ref, model.ID, model.Name, "text", model.Model, "text")
			}
		}
	}
	if m.svc.videoModels != nil {
		m.svc.videoModels.mu.Lock()
		for _, model := range m.svc.videoModels.users {
			if model.OwnerID == user.ID {
				appendModel("user:"+model.ID, model.ID, model.Name, "video", model.Model, model.Protocol)
			}
		}
		m.svc.videoModels.mu.Unlock()
	}
	return out, nil
}

func (s *service) personalReference(ctx context.Context, ref string) (*rating.Version, error) {
	user, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	if s.models != nil {
		for _, model := range s.models.List(user.ID) {
			if model.Ref == ref && model.Source == "user" && model.ReferencePrice != nil {
				value := rating.CloneVersion(*model.ReferencePrice)
				return &value, nil
			}
		}
	}
	if source, ok := s.retailPricing.(personalReferenceSource); ok {
		return source.ResolvePersonalReference(ctx, ref)
	}
	return nil, nil
}

func (s *service) ownedVideoUsage(ctx context.Context, ref, id string, u meter.Usage) meter.Usage {
	op := rating.Operation(ctx)
	if op == "" {
		op = id
	}
	var quote *rating.Quote
	if u.Billing != nil && u.Billing.Quote != nil && u.Billing.Quote.Version.Scope == "personal_reference" {
		value := rating.CloneQuote(*u.Billing.Quote)
		quote = &value
	}
	u.Billing = &rating.Settlement{OperationID: op, InvocationID: id, AttemptID: id + ":upstream", Payer: "user_owned", Purpose: "user", ExecutionStatus: u.Status, Status: "exempt", Eligibility: "user_owned"}
	u.Billing.Quote = quote
	var reference *rating.Version
	if snapshot, ok := rating.Snapshot(ctx); ok && snapshot.Scope == "personal_reference" && snapshot.Kind == "video" {
		reference = &snapshot
	} else {
		reference, _ = s.personalReference(ctx, ref)
	}
	if reference != nil {
		u = (modelPrice{Plan: reference}).Receipt(u)
		if result := u.Billing.Result; result != nil && result.Status == "ready" {
			value := result.TotalMicros
			u.Billing.Cost = &rating.Cost{Status: "estimated", EstimatedMicros: &value, Result: result}
		}
	}
	u.ActualCost, u.EstimatedCost, u.Settled = "0", "", true
	u.Billing.Payer, u.Billing.Status, u.Billing.Eligibility = "user_owned", "exempt", "user_owned"
	return u
}

func (s *service) describePersonalVideo(ctx context.Context, model VideoModelDTO) VideoModelDTO {
	if !strings.HasPrefix(model.Ref, "user:") {
		return model
	}
	if reference, err := s.personalReference(ctx, model.Ref); err == nil && reference != nil {
		description := rating.Describe(*reference)
		model.ReferencePrice, model.PriceDescription = reference, &description
	}
	return model
}
