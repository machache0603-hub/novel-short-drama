package app

import (
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
)

// 兼容旧候选独立售价：最大候选报价只作本次授权上界，不生成统一商业售价。
// 预留仍为实际首候选报价；候选切换前再调整，且不能突破本次助手剩余额度。
func (s *service) authorizeLegacyQuote(ctx context.Context, u *meter.Usage, a *routeAdmission, input, output int, durationMS int64) error {
	if u == nil || u.Billing == nil || u.Billing.Quote == nil {
		return nil
	}
	q := u.Billing.Quote
	if !q.Version.Legacy {
		return nil
	}
	maxAuthorized := q.AuthorizedMicros
	unknown := !q.EstimateKnown
	if a != nil {
		for _, target := range a.targets {
			if target.Price == nil {
				continue
			}
			candidateOutput := output
			if input >= 0 && output >= 0 {
				configured, e := s.textTargetContext(ctx, target)
				if e != nil {
					continue
				}
				candidateOutput = ai.MaxOutputTokens(configured, target.Base)
			}
			candidate, e := target.Price.Quote(input, candidateOutput, durationMS, q.Specification)
			if e != nil {
				return e
			}
			if !candidate.EstimateKnown {
				unknown = true
				continue
			}
			if candidate.ReservedMicros > maxAuthorized {
				maxAuthorized = candidate.ReservedMicros
			}
		}
	}
	if ceiling, limited := chat.CostCeiling(ctx); limited {
		if ceiling < 0 {
			ceiling = 0
		}
		q.LegacyAuthorizationCeiling = &ceiling
		if maxAuthorized > ceiling {
			maxAuthorized = ceiling
		}
	}
	q.LegacyUnknownExposure = unknown
	q.AuthorizedMicros = maxAuthorized
	q.Fingerprint = rating.Fingerprint(*q)
	return nil
}
