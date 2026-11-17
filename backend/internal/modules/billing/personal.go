package billing

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/rating"
	"context"
)

type personalDocument struct {
	Price *rating.Version `json:"price,omitempty"`
}

func (s *service) personalOffering(ctx context.Context, ref string) (rating.Offering, error) {
	user, ok := ctxutil.CurrentUser(ctx)
	if !ok || user.ID <= 0 {
		return rating.Offering{}, ErrUnauthorized
	}
	inventory, ok := s.inventory.(PersonalInventory)
	if !ok {
		return rating.Offering{}, ErrNotFound
	}
	items, e := inventory.BillingPersonalOfferings(ctx)
	if e != nil {
		return rating.Offering{}, e
	}
	for _, o := range items {
		if o.Model == ref && o.Scope == "personal_reference" {
			return o, nil
		}
	}
	return rating.Offering{}, ErrNotFound
}
func (s *service) PersonalReference(ctx context.Context, ref string) (PersonalPriceDTO, error) {
	o, e := s.personalOffering(ctx, ref)
	if e != nil {
		return PersonalPriceDTO{}, e
	}
	d, e := s.repo.load(ctx, "reference:"+o.Subject)
	if e != nil {
		return PersonalPriceDTO{}, e
	}
	var p personalDocument
	if e = decode(d.Data, &p); e != nil {
		return PersonalPriceDTO{}, e
	}
	out := PersonalPriceDTO{Offering: o, Revision: revision(d.Revision), ReferencePrice: p.Price, Description: rating.Description{Status: "own", Label: "个人渠道 · 不扣本站余额", Scope: "personal_reference"}}
	if p.Price != nil {
		out.Description = rating.Describe(*p.Price)
	}
	return out, nil
}
func (s *service) SavePersonalReference(ctx context.Context, ref string, req PersonalPriceReq) (PersonalPriceDTO, error) {
	if ctxutil.IsReadOnly(ctx) {
		return PersonalPriceDTO{}, ErrForbidden
	}
	o, e := s.personalOffering(ctx, ref)
	if e != nil {
		return PersonalPriceDTO{}, e
	}
	v := rating.CloneVersion(req.Price)
	v.Subject, v.Kind, v.Scope = o.Subject, o.Kind, "personal_reference"
	v.Legacy = false
	v.LegacyMode = ""
	v.CreatedAt = now()
	v.PublishedAt = ""
	v.ID = "reference_" + rating.Fingerprint(v)
	if e = rating.ValidateOffering(v, o); e != nil {
		return PersonalPriceDTO{}, errs.InvalidParam(160003, "个人参考价无效: "+e.Error())
	}
	e = s.edit(ctx, "reference:"+o.Subject, func(d *document) error {
		if revision(d.Revision) != req.Revision {
			return ErrConflict
		}
		d.Data = encode(personalDocument{Price: &v})
		return nil
	})
	if e != nil {
		return PersonalPriceDTO{}, e
	}
	return s.PersonalReference(ctx, ref)
}
func (s *service) DeletePersonalReference(ctx context.Context, ref, rev string) error {
	if ctxutil.IsReadOnly(ctx) {
		return ErrForbidden
	}
	o, e := s.personalOffering(ctx, ref)
	if e != nil {
		return e
	}
	return s.edit(ctx, "reference:"+o.Subject, func(d *document) error {
		if revision(d.Revision) != rev {
			return ErrConflict
		}
		d.Data = encode(personalDocument{})
		return nil
	})
}
func (s *service) ResolvePersonalReference(ctx context.Context, ref string) (*rating.Version, error) {
	out, e := s.PersonalReference(ctx, ref)
	if e != nil {
		return nil, e
	}
	return out.ReferencePrice, nil
}
