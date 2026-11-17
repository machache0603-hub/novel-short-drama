package billing

import (
	"backend/internal/pkg/rating"
	"context"
	"errors"
	"testing"
)

func pricedInventory(t *testing.T, s *service) rating.Version {
	v := testVersion(t, "per_request")
	s.inventory = &ledgerTestInventory{list: []rating.Offering{{Subject: v.Subject, Kind: v.Kind, Scope: v.Scope, Metrics: []string{rating.InvocationCount, rating.InputTokens, rating.OutputTokens}, Candidates: []rating.Candidate{{ID: "channel", Model: "model", Active: true, Metrics: []string{rating.InvocationCount, rating.InputTokens, rating.OutputTokens}}}}}}
	return v
}
func TestDraftPublishCASImmutableVersionAndHistoricQuote(t *testing.T) {
	s, _ := ledgerService(t)
	ctx := context.Background()
	v := pricedInventory(t, s)
	draft, e := s.SaveDraft(ctx, v.Subject, DraftReq{Revision: "0", Draft: v})
	if e != nil {
		t.Fatal(e)
	}
	if draft.Published != nil || draft.Description.Status != "unpriced" {
		t.Fatal("draft became public", draft)
	}
	published, e := s.Publish(ctx, v.Subject, PublishReq{Revision: draft.Revision})
	if e != nil || published.Published == nil {
		t.Fatal(published, e)
	}
	old := rating.CloneVersion(*published.Published)
	b := testSettlement(t, old, "queued")
	if _, e = s.Begin(ctx, 1, "queued", "排队原价", b); e != nil {
		t.Fatal(e)
	}
	v.Items[0].RateMicros = 900000
	newDraft, e := s.SaveDraft(ctx, v.Subject, DraftReq{Revision: published.Revision, Draft: v})
	if e != nil {
		t.Fatal(e)
	}
	if _, e = s.SaveDraft(ctx, v.Subject, DraftReq{Revision: published.Revision, Draft: v}); !errors.Is(e, ErrConflict) {
		t.Fatal("stale admin overwrote draft", e)
	}
	if newDraft.Published.ID != old.ID || newDraft.Published.Items[0].RateMicros != 100000 {
		t.Fatal("published mutated", newDraft)
	}
	newPrice, e := s.Publish(ctx, v.Subject, PublishReq{Revision: newDraft.Revision})
	if e != nil || newPrice.Published.ID == old.ID {
		t.Fatal(newPrice, e)
	}
	r, e := s.Observe(ctx, 1, "queued", successFacts(b, "queued", 1, 1))
	if e != nil || r.Settlement.Result.TotalMicros != 100000 || r.Settlement.Quote.Version.ID != old.ID {
		t.Fatal("queued call used newly published price", r, e)
	}
	document, e := s.repo.load(ctx, "price:"+v.Subject)
	var saved priceDocument
	_ = decode(document.Data, &saved)
	if e != nil || len(saved.Versions) != 2 {
		t.Fatal(saved, e)
	}
}
func TestPublishRejectsChangedCapabilitiesAndMissingOrOverlappingSpecs(t *testing.T) {
	s, _ := ledgerService(t)
	ctx := context.Background()
	v := pricedInventory(t, s)
	v.Kind = "image"
	v.Domains = map[string][]string{"resolution": {"1K", "2K"}}
	v.Items[0].Conditions = []rating.Condition{{Field: "resolution", Op: "in", Values: []string{"1K"}}}
	inventory := s.inventory.(*ledgerTestInventory)
	inventory.list[0].Kind = "image"
	inventory.list[0].Domains = v.Domains
	if _, e := s.SaveDraft(ctx, v.Subject, DraftReq{Revision: "0", Draft: v}); e == nil {
		t.Fatal("uncovered 2K published as zero")
	}
	v.Items[0].Conditions = nil
	v.Items = append(v.Items, v.Items[0])
	v.Items[1].ID = "overlap"
	if _, e := s.SaveDraft(ctx, v.Subject, DraftReq{Revision: "0", Draft: v}); e == nil {
		t.Fatal("overlapping price items accepted")
	}
	v = testVersion(t, "per_token")
	v.Kind = "image"
	v.Domains = nil
	inventory.list[0].Domains = nil
	d, e := s.SaveDraft(ctx, v.Subject, DraftReq{Revision: "0", Draft: v})
	if e != nil {
		t.Fatal(e)
	}
	inventory.list[0].Candidates[0].Metrics = []string{rating.InvocationCount}
	if _, e = s.Publish(ctx, v.Subject, PublishReq{Revision: d.Revision}); e == nil {
		t.Fatal("new incompatible candidate accepted at publish")
	}
}
func TestLegacyMigrationIdempotentNoWalletOrHistoryMutation(t *testing.T) {
	s, m := ledgerService(t)
	ctx := context.Background()
	v := pricedInventory(t, s)
	v.Legacy = true
	v.LegacyMode = "per_request"
	v.Policy.Success = "legacy_terminal"
	v.Policy.Auxiliary = "user"
	inv := s.inventory.(*ledgerTestInventory)
	inv.list[0].Legacy = &v
	inv.list = append(inv.list, rating.Offering{Subject: "route-text:differ", Kind: "text", Scope: "retail", Compatibility: "legacy_candidates_differ"})
	count, e := s.Migrate(ctx)
	if e != nil || count != 1 {
		t.Fatal(count, e)
	}
	before, e := s.repo.load(ctx, "price:"+v.Subject)
	if e != nil {
		t.Fatal(e)
	}
	count, e = s.Migrate(ctx)
	after, _ := s.repo.load(ctx, "price:"+v.Subject)
	if e != nil || count != 0 || rating.Fingerprint(before) != rating.Fingerprint(after) || len(m.actions) != 0 {
		t.Fatal("migration repeated or moved money", count, e, m.actions)
	}
	p, e := s.Price(ctx, v.Subject)
	if e != nil || p.Published != nil || !p.Description.Legacy {
		t.Fatal(p, e)
	}
	different, e := s.repo.load(ctx, "price:route-text:differ")
	if e != nil || different.Revision != 0 {
		t.Fatal("invented uniform price", different, e)
	}
}
func TestConflictReceiptPreservesOriginalAndNoSecondDebit(t *testing.T) {
	s, m := ledgerService(t)
	ctx := context.Background()
	b := testSettlement(t, testVersion(t, "per_token"), "conflict")
	if _, e := s.Begin(ctx, 1, "conflict", "回执冲突", b); e != nil {
		t.Fatal(e)
	}
	original := successFacts(b, "conflict", 10, 20)
	if _, e := s.Observe(ctx, 1, "conflict", original); e != nil {
		t.Fatal(e)
	}
	changed := successFacts(b, "conflict", 100, 200)
	r, e := s.Observe(ctx, 1, "conflict", changed)
	if e != nil || r.Settlement.Status != "review" || m.commitCount["debit"] != 1 || r.Settlement.Result.TotalMicros != 50 {
		t.Fatal(r, e, m.commitCount)
	}
	r, e = s.Observe(ctx, 1, "conflict", original)
	if e != nil || r.Settlement.Status != "review" || m.commitCount["debit"] != 1 {
		t.Fatal("valid replay hid conflict", r, e)
	}
}
func TestAttemptJournalCostsNeverBecomeRetailAndRequireIntent(t *testing.T) {
	s, m := ledgerService(t)
	ctx := context.Background()
	a := rating.Attempt{ID: "i:attempt:1", OperationID: "o", InvocationID: "i", Channel: "c", Model: "exact", Status: "failed"}
	if e := s.RecordAttempt(ctx, 1, a); !errors.Is(e, ErrConflict) {
		t.Fatal(e)
	}
	a.Status = "intent"
	if e := s.RecordAttempt(ctx, 1, a); e != nil {
		t.Fatal(e)
	}
	a.Status = "failed"
	n := int64(200)
	a.Cost = &rating.Cost{Status: "actual", Currency: "CNY", ActualMicros: &n}
	if e := s.RecordAttempt(ctx, 1, a); e != nil {
		t.Fatal(e)
	}
	if e := s.RecordAttempt(ctx, 1, a); e != nil {
		t.Fatal(e)
	}
	if len(m.actions) > 0 {
		t.Fatal("attempt consumption charged user", m.actions)
	}
	docs, e := s.repo.list(ctx, "attempt:1:")
	if e != nil || len(docs) != 1 {
		t.Fatal(docs, e)
	}
}
