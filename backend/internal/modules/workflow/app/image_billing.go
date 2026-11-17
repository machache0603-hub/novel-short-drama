package app

import (
	"backend/internal/modules/workflow/domain"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

func imageRequestResolution(protocol string, r imagegen.RequestDTO) string {
	if r.Resolution != "" {
		return r.Resolution
	}
	if c := imagegen.Capabilities(protocol, r.Model); c != nil {
		return c.DefaultResolution
	}
	return ""
}

// A local tariff is an estimate, never an upstream success or a settled charge.
func imagePriceQuote(price *modelPrice, resolution string) meter.Usage {
	quote := meter.Usage{Status: "pending", Resolution: resolution}
	if price != nil && price.Validate(price.Mode) == nil {
		if u, err := quoteUsage(context.Background(), "", price, rating.Specification{"resolution": resolution}, -1, -1, 0); err == nil {
			quote = u
		}
	}
	return quote
}

func imageTargetQuote(target routeTarget, request imagegen.RequestDTO) (meter.Usage, error) {
	price := target.Price
	if price == nil && imagegen.Protocol(target.Protocol) == imagegen.ProtocolXuetian && imagegen.ValidatePrice(target.UnitPrice) == nil {
		// This legacy synchronous driver charges the configured fixed unit price.
		price = &modelPrice{Mode: "per_request", UnitPrice: target.UnitPrice}
	}
	resolution := imageRequestResolution(target.Protocol, request)
	if price == nil {
		return meter.Usage{Status: "pending", Resolution: resolution}, nil
	}
	return quoteUsage(context.Background(), "", price, rating.Specification{"resolution": resolution, "quality": request.Quality}, -1, -1, 0)
}

func (s *service) beginImageBilling(ctx context.Context, userID int64, id, title string, quote meter.Usage) error {
	bindQuoteIdentity(ctx, id, &quote)
	if s.billing == nil {
		return nil
	}
	if quote.EstimatedCost == "" && (quote.Billing == nil || quote.Billing.Quote == nil) {
		return s.billing.Begin(ctx, userID, id, title)
	}
	quoted, ok := s.billing.(interface {
		BeginQuoted(context.Context, int64, string, string, meter.Usage) error
	})
	if !ok {
		return fmt.Errorf("图片计费预留服务尚未配置")
	}
	return quoted.BeginQuoted(ctx, userID, id, title, quote)
}

func (s *service) reserveImageBilling(ctx context.Context, userID int64, id string, quote meter.Usage) error {
	bindQuoteIdentity(ctx, id, &quote)
	if s.billing == nil || id == "" {
		return nil
	}
	if quote.EstimatedCost != "" {
		reserve, ok := s.billing.(interface {
			Reserve(context.Context, int64, string, meter.Usage) error
		})
		if !ok {
			return fmt.Errorf("图片计费预留服务尚未配置")
		}
		return reserve.Reserve(ctx, userID, id, quote)
	}
	unknown, ok := s.billing.(interface {
		ReserveUnknown(context.Context, int64, string, meter.Usage) error
	})
	if !ok {
		return fmt.Errorf("图片未知费用预留服务尚未配置")
	}
	return unknown.ReserveUnknown(ctx, userID, id, quote)
}

// Prefer the actual saved wire size when restoring historical tiered tariffs.
// Never use the current administrator settings to reprice an existing request.
func imageSubmissionResolution(r domain.ImageSubmission) string {
	var body struct{ Model, Size string }
	if json.Unmarshal(r.Submission.Body, &body) == nil && body.Size != "" {
		size := strings.ToUpper(body.Size)
		if size == "1K" || size == "2K" || size == "4K" {
			return size
		}
		width, height, ok := strings.Cut(strings.ToLower(body.Size), "x")
		w, ew := strconv.Atoi(width)
		h, eh := strconv.Atoi(height)
		if ok && ew == nil && eh == nil && w > 0 && h > 0 {
			if max(w, h) <= 1024 {
				return "1K"
			}
			if max(w, h) <= 2048 {
				return "2K"
			}
			return "4K"
		}
		return "" // auto/invalid historical size has no certain billing tier.
	}
	if p := r.Delivery.Version.Params; p != nil && p.Resolution != "" {
		return p.Resolution
	}
	return imageRequestResolution(imagegen.ProtocolTasks, imagegen.RequestDTO{Model: body.Model})
}

func (s *service) restoreImageQuote(ctx context.Context, r *domain.ImageSubmission) error {
	if r.TerminalError != "" || r.Price == nil || r.Delivery.Usage != nil && (r.Delivery.Usage.Settled || r.Delivery.Usage.EstimatedCost != "") {
		return nil
	}
	price := modelPriceFromImageSnapshot(*r.Price)
	quote := imagePriceQuote(&price, imageSubmissionResolution(*r))
	if quote.EstimatedCost == "" {
		return nil // Unknown token fees retain the conservative reservation.
	}
	if r.Delivery.Usage != nil && r.Delivery.Usage.Status != "" {
		quote.Status = r.Delivery.Usage.Status
	}
	trace := s.imageControlEvent(ctx, *r, "已按原任务本站售价恢复预估占用；未扣费或退款，暂停状态保持")
	// Already admitted work must retain its original liability even when another
	// unknown reservation exists. Observe only narrows the old unknown hold; it
	// does not authorize a new request, debit money, or create a ledger entry.
	return s.observeImageSubmission(ctx, r, trace, quote)
}
