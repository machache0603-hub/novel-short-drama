package billing

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/rating"
	"context"
	"errors"
	"fmt"
	"testing"
)

type testPersonalCatalog struct{ ledgerTestInventory }

func (c *testPersonalCatalog) BillingPersonalOfferings(ctx context.Context) ([]rating.Offering, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok {
		return nil, ErrUnauthorized
	}
	ref := fmt.Sprintf("user:vm_%d", u.ID)
	return []rating.Offering{{Subject: fmt.Sprintf("personal:%d:vm_%d", u.ID, u.ID), Model: ref, Kind: "video", Scope: "personal_reference", Metrics: []string{rating.InvocationCount, rating.RequestedDuration}}}, nil
}
func TestPersonalReferenceOwnershipCASRestartAndNoWallet(t *testing.T) {
	s, m := ledgerService(t)
	s.inventory = &testPersonalCatalog{}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	v, e := rating.BuildTemplate(rating.Template{Mode: "per_second", UnitPrice: "0.000001"}, "forged", "retail", "video")
	if e != nil {
		t.Fatal(e)
	}
	out, e := s.SavePersonalReference(ctx, "user:vm_1", PersonalPriceReq{Revision: "0", Price: v})
	if e != nil || out.ReferencePrice.Subject != "personal:1:vm_1" || out.ReferencePrice.Scope != "personal_reference" {
		t.Fatal(out, e)
	}
	if len(m.actions) > 0 {
		t.Fatal("personal reference wrote wallet")
	}
	if _, e = s.PersonalReference(other, "user:vm_1"); !errors.Is(e, ErrNotFound) {
		t.Fatal("other owner reference read", e)
	}
	if _, e = s.SavePersonalReference(ctx, "user:vm_1", PersonalPriceReq{Revision: "0", Price: v}); !errors.Is(e, ErrConflict) {
		t.Fatal("stale reference overwritten", e)
	}
	restarted := &service{repo: s.repo, money: m, inventory: s.inventory}
	reference, e := restarted.ResolvePersonalReference(ctx, "user:vm_1")
	if e != nil || reference.ID != out.ReferencePrice.ID {
		t.Fatal(reference, e)
	}
	if e = restarted.DeletePersonalReference(ctxutil.WithReadOnly(ctx, true), "user:vm_1", out.Revision); !errors.Is(e, ErrForbidden) {
		t.Fatal(e)
	}
	if e = restarted.DeletePersonalReference(ctx, "user:vm_1", out.Revision); e != nil {
		t.Fatal(e)
	}
	reference, e = restarted.ResolvePersonalReference(ctx, "user:vm_1")
	if e != nil || reference != nil {
		t.Fatal(reference, e)
	}
}
