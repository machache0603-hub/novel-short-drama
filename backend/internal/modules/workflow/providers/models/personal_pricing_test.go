package models

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/rating"
	"encoding/json"
	"fmt"
	"testing"
)

func TestPersonalReferencePriceSurvivesReloadAndCannotChangeOwnerScope(t *testing.T) {
	root := t.TempDir()
	r, e := NewRegistry(NewFileUserModelStore(root), nil)
	if e != nil {
		t.Fatal(e)
	}
	v, e := rating.BuildTemplate(rating.Template{Mode: "per_token", InputPrice: "2", OutputPrice: "5"}, "victim-model", "retail", "text")
	if e != nil {
		t.Fatal(e)
	}
	req := domain.UserModelReq{Name: "mine", Base: "https://api.example.com/v1", Model: "mine-text", Key: "private-key", ReferencePrice: &v, ExecutionSettings: &domain.ModelExecutionSettings{MaxOutputTokens: 400, OutputTokenParameter: "max_completion_tokens"}}
	created, e := r.Create(req, 7)
	if e != nil {
		t.Fatal(e)
	}
	want := fmt.Sprintf("personal:7:%s", created.ID)
	if created.ReferencePrice.Subject != want || created.ReferencePrice.Scope != "personal_reference" || created.PriceDescription.Status != "own" {
		t.Fatalf("untrusted billing scope accepted: %+v", created)
	}
	fresh, e := NewRegistry(NewFileUserModelStore(root), nil)
	if e != nil {
		t.Fatal(e)
	}
	list := fresh.List(7)
	if len(list) != 1 || list[0].ReferencePrice.Subject != want || list[0].ExecutionSettings.MaxOutputTokens != 400 {
		t.Fatal("reference/execution lost after restart", list)
	}
	if len(fresh.List(8)) != 0 {
		t.Fatal("another owner sees reference price")
	}
	update := domain.UserModelReq{Name: created.Name, Base: created.Base, Model: created.Model}
	if _, e = fresh.Update(created.ID, update, 7); e != nil {
		t.Fatal(e)
	}
	if fresh.List(7)[0].ReferencePrice == nil {
		t.Fatal("omitted reference cleared")
	}
	var clear domain.UserModelReq
	raw := fmt.Sprintf(`{"name":"mine","base":"https://api.example.com/v1","model":"mine-text","referencePrice":null}`)
	if e = json.Unmarshal([]byte(raw), &clear); e != nil {
		t.Fatal(e)
	}
	updated, e := fresh.Update(created.ID, clear, 7)
	if e != nil || updated.ReferencePrice != nil {
		t.Fatalf("explicit null did not clear: %+v %v", updated, e)
	}
	if updated.ExecutionSettings == nil || updated.ExecutionSettings.MaxOutputTokens != 400 {
		t.Fatal("price edit changed execution settings", updated)
	}
}

func TestPersonalReferenceInvalidPriceLeavesModelUnchanged(t *testing.T) {
	r, e := NewRegistry(NewFileUserModelStore(t.TempDir()), nil)
	if e != nil {
		t.Fatal(e)
	}
	created, e := r.Create(domain.UserModelReq{Name: "mine", Base: "https://api.example.com", Model: "m", Key: "secret"}, 9)
	if e != nil {
		t.Fatal(e)
	}
	_, e = r.Update(created.ID, domain.UserModelReq{Name: "changed", Base: "https://changed.example.com", Model: "other", ReferencePrice: &rating.Version{}}, 9)
	if e == nil {
		t.Fatal("invalid price accepted")
	}
	if got := r.List(9)[0]; got.Name != created.Name || got.Base != created.Base || got.Model != created.Model {
		t.Fatalf("invalid edit mutated live model: %+v", got)
	}
}
