package app

import (
	"backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"testing"
)

type ownReferencePrices struct {
	*localRetailPrices
	reference *rating.Version
	ref       string
}

func (s *ownReferencePrices) ResolvePersonalReference(ctx context.Context, ref string) (*rating.Version, error) {
	u, _ := ctxutil.CurrentUser(ctx)
	if u.ID == 1 && ref == s.ref {
		v := rating.CloneVersion(*s.reference)
		return &v, nil
	}
	return nil, nil
}

func TestPersonalInventoryOwnVideoReferenceAndNoSiteCharge(t *testing.T) {
	s := newTestService(t)
	s.videoModels.users = []userVideoModel{{ID: "vm_mine", OwnerID: 1, Name: "mine", Model: "seedance-2.0-fast", Protocol: videotasks.Protocol, Base: "https://mine.example.com", Key: "secret"}, {ID: "vm_other", OwnerID: 2, Name: "other", Model: "seedance-2.0-fast", Protocol: videotasks.Protocol, Base: "https://other.example.com", Key: "other-secret"}}
	ref := "user:vm_mine"
	v := publishedPlan(t, "personal:1:vm_mine", "personal_reference", "video", "per_second", "0.5")
	s.retailPricing = &ownReferencePrices{localRetailPrices: &localRetailPrices{plans: map[string]rating.Version{}}, reference: &v, ref: ref}
	list, e := (&Module{svc: s}).BillingPersonalOfferings(testWorkflowContext())
	if e != nil {
		t.Fatal(e)
	}
	if len(list) != 1 || list[0].Model != ref || list[0].Subject != v.Subject {
		t.Fatal("owner isolation or stable reference lost", list)
	}
	duration := int64(5000)
	u := s.ownedVideoUsage(testWorkflowContext(), ref, "owned-invocation", meter.Usage{Status: "succeeded", DurationSec: 5, DurationMS: &duration})
	if u.ActualCost != "0" || u.Billing.Payer != "user_owned" || u.Billing.Cost == nil || u.Billing.Cost.Status != "estimated" || u.Billing.Cost.EstimatedMicros == nil || *u.Billing.Cost.EstimatedMicros != 2500000 || u.Billing.Cost.ActualMicros != nil {
		t.Fatalf("personal estimate treated as site charge or upstream actual: %+v %+v", u, u.Billing)
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	if value, e := s.personalReference(other, ref); e != nil || value != nil {
		t.Fatal("another owner retrieved personal reference", value, e)
	}
}
