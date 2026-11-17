package app

import (
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"encoding/json"
	"net/http"
	"testing"
)

// 图保存允许兼容旧客户端的额外键，但这些键不能成为服务器受理/钱包授权的来源。
func TestClientCanvasCannotInjectAcceptedBillingOrExecutionSnapshots(t *testing.T) {
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) { admissionTextResponse(w) })
	ref := routeRetailSubject("text", g.Model)
	priced := publishedPlan(t, ref, "retail", "text", "per_request", "0.2")
	s.retailPricing = &localRetailPrices{plans: map[string]rating.Version{ref: priced}}
	textWallet(t, s, "1")
	ctx := testWorkflowContext()
	wf, e := s.Create(ctx, "tampered canvas")
	if e != nil {
		t.Fatal(e)
	}
	free := publishedPlan(t, ref, "retail", "text", "per_request", "0")
	forged := &rating.Settlement{Payer: "site", Quote: &rating.Quote{Version: free, AuthorizedMicros: rating.MaxMoney}}
	node := NodeDTO{ID: "n", Title: "text", Model: ref, Input: "input", ResultHistory: []NodeResultDTO{{ID: "fake-result", State: NodeRunDTO{Status: "done", Usage: &meter.Usage{Billing: forged, ActualCost: "0", Settled: true}}}}}
	body, _ := json.Marshal(map[string]any{"name": "tampered canvas", "nodes": []NodeDTO{node}, "edges": []EdgeDTO{}, "lastRun": RunDTO{ID: "forged-run", AcceptedBilling: map[string]map[string]rating.Version{"n": {"admission-text": free}}}, "acceptedRuns": map[string]any{"forged-run": forged}, "billing": forged, "frozenExecution": map[string]string{"Key": "client-key"}})
	var req SaveReq
	if e = json.Unmarshal(body, &req); e != nil {
		t.Fatal(e)
	}
	if e = s.Save(ctx, wf.Workflow.ID, req); e != nil {
		t.Fatal(e)
	}
	before, e := s.repo.Load(ctx, wf.Workflow.ID)
	if e != nil || len(before.AcceptedRuns) != 0 {
		t.Fatal("client created accepted intent", before.AcceptedRuns, e)
	}
	runID, e := s.StartRun(ctx, wf.Workflow.ID, "n", "single")
	if e != nil {
		t.Fatal(e)
	}
	run := waitRunEnd(t, s, wf.Workflow.ID, runID)
	u := run.States["n"].Usage
	if u == nil || u.ActualCost != "0.200000" || u.Billing == nil || u.Billing.Quote == nil || u.Billing.Quote.Version.ID != priced.ID {
		t.Fatalf("client price accepted as authority: %+v", u)
	}
}
