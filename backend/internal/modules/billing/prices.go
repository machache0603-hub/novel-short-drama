package billing

import (
	"context"
	"fmt"
	"strings"
	"time"

	"backend/internal/pkg/errs"
	"backend/internal/pkg/rating"
)

func (s *service) offering(ctx context.Context, subject string) (rating.Offering, error) {
	list, e := s.inventory.BillingOfferings(ctx)
	if e != nil {
		return rating.Offering{}, e
	}
	for _, o := range list {
		if o.Subject == subject {
			return o, nil
		}
	}
	return rating.Offering{}, ErrNotFound
}
func (s *service) Price(ctx context.Context, subject string) (PriceDTO, error) {
	o, e := s.offering(ctx, subject)
	if e != nil {
		return PriceDTO{}, e
	}
	d, e := s.repo.load(ctx, "price:"+subject)
	if e != nil {
		return PriceDTO{}, e
	}
	var p priceDocument
	if e = decode(d.Data, &p); e != nil {
		return PriceDTO{}, e
	}
	out := PriceDTO{Offering: o, Revision: revision(d.Revision), Draft: p.Draft, Description: rating.Description{Status: "unpriced", Label: "未定价"}}
	for _, v := range p.Versions {
		if v.ID == p.Published {
			copy := v
			out.Published = &copy
			out.Description = rating.Describe(v)
		}
	}
	if out.Published == nil && o.Legacy != nil {
		out.Description = rating.Describe(*o.Legacy)
		out.Description.Detail = "兼容旧价目；管理员发布后启用统一售价"
	}
	if out.Published == nil && strings.Contains(o.Compatibility, "differ") {
		out.Description = rating.Description{Status: "priced", Label: "沿用各候选旧售价，尚未发布统一售价", Legacy: true}
	}
	return out, nil
}
func (s *service) Prices(ctx context.Context) (PriceListDTO, error) {
	offerings, e := s.inventory.BillingOfferings(ctx)
	if e != nil {
		return PriceListDTO{}, e
	}
	docs, e := s.repo.list(ctx, "price:")
	if e != nil {
		return PriceListDTO{}, e
	}
	index := map[string]document{}
	for _, d := range docs {
		index[strings.TrimPrefix(d.Key, "price:")] = d
	}
	out := PriceListDTO{List: []PriceDTO{}, Metrics: rating.Metrics()}
	for _, o := range offerings {
		d := index[o.Subject]
		var p priceDocument
		if e = decode(d.Data, &p); e != nil {
			return out, e
		}
		row := PriceDTO{Offering: o, Revision: revision(d.Revision), Draft: p.Draft, Description: rating.Description{Status: "unpriced", Label: "未定价"}}
		for _, v := range p.Versions {
			if v.ID == p.Published {
				copy := v
				row.Published = &copy
				row.Description = rating.Describe(v)
			}
		}
		if row.Published == nil && o.Legacy != nil {
			row.Description = rating.Describe(*o.Legacy)
		}
		if row.Published == nil && strings.Contains(o.Compatibility, "differ") {
			row.Description = rating.Description{Status: "priced", Label: "沿用各候选旧售价，尚未发布统一售价", Legacy: true}
		}
		out.List = append(out.List, row)
	}
	return out, nil
}
func (s *service) SaveDraft(ctx context.Context, subject string, req DraftReq) (PriceDTO, error) {
	o, e := s.offering(ctx, subject)
	if e != nil {
		return PriceDTO{}, e
	}
	v := req.Draft
	v.Subject, v.Scope, v.Kind = subject, o.Scope, o.Kind
	v.ID, v.PublishedAt = "", ""
	v.Legacy = false
	if e = rating.ValidateOffering(v, o); e != nil {
		return PriceDTO{}, errs.InvalidParam(160003, "价格草稿无效: "+e.Error())
	}
	e = s.edit(ctx, "price:"+subject, func(d *document) error {
		if revision(d.Revision) != req.Revision {
			return ErrConflict
		}
		var p priceDocument
		if e := decode(d.Data, &p); e != nil {
			return e
		}
		v.CreatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		p.Draft = &v
		d.Data = encode(p)
		return nil
	})
	if e != nil {
		return PriceDTO{}, e
	}
	return s.Price(ctx, subject)
}
func (s *service) Publish(ctx context.Context, subject string, req PublishReq) (PriceDTO, error) {
	o, e := s.offering(ctx, subject)
	if e != nil {
		return PriceDTO{}, e
	}
	e = s.edit(ctx, "price:"+subject, func(d *document) error {
		if revision(d.Revision) != req.Revision {
			return ErrConflict
		}
		var p priceDocument
		if e := decode(d.Data, &p); e != nil {
			return e
		}
		if p.Draft == nil {
			return fmt.Errorf("没有可发布的草稿: %w", ErrInvalid)
		}
		v := *p.Draft
		if e := rating.ValidateOffering(v, o); e != nil {
			return errs.InvalidParam(160003, "价格发布校验失败: "+e.Error())
		}
		v.PublishedAt = time.Now().UTC().Format(time.RFC3339Nano)
		v.ID = "price_" + rating.Fingerprint(v)
		p.Versions = append(p.Versions, v)
		p.Published = v.ID
		p.Draft = nil
		d.Data = encode(p)
		return nil
	})
	if e != nil {
		return PriceDTO{}, e
	}
	return s.Price(ctx, subject)
}
func (s *service) ResolveRetail(ctx context.Context, subject string, fallback rating.Version, spec rating.Specification) (rating.Version, error) {
	d, e := s.repo.load(ctx, "price:"+subject)
	if e != nil {
		return rating.Version{}, e
	}
	var p priceDocument
	if e = decode(d.Data, &p); e != nil {
		return rating.Version{}, e
	}
	for _, v := range p.Versions {
		if v.ID == p.Published {
			if len(spec) > 0 {
				if _, e := rating.Evaluate(rating.Evaluation{Version: v, Specification: spec, Quantities: map[string]int64{}}); e != nil {
					return rating.Version{}, e
				}
			}
			return v, nil
		}
	}
	return fallback, nil
}
func (s *service) Preview(ctx context.Context, in rating.Evaluation) (rating.Result, error) {
	if e := ctx.Err(); e != nil {
		return rating.Result{}, e
	}
	return rating.Evaluate(in)
}

// Migrate 只把可解释旧价登记为兼容版本，不发布统一新价、不建钱包账或重写任何历史记录。
func (s *service) Migrate(ctx context.Context) (int, error) {
	offerings, e := s.inventory.BillingOfferings(ctx)
	if e != nil {
		return 0, e
	}
	count := 0
	for _, o := range offerings {
		if o.Legacy == nil || strings.Contains(o.Compatibility, "differ") {
			continue
		}
		added := false
		e = s.edit(ctx, "price:"+o.Subject, func(d *document) error {
			added = false
			var p priceDocument
			if e := decode(d.Data, &p); e != nil {
				return e
			}
			for _, v := range p.Versions {
				if v.ID == o.Legacy.ID {
					return nil
				}
			}
			p.Versions = append(p.Versions, *o.Legacy)
			d.Data = encode(p)
			added = true
			return nil
		})
		if e != nil {
			return count, fmt.Errorf("登记旧价 %s: %w", o.Subject, e)
		}
		if added {
			count++
		}
	}
	return count, nil
}
