package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/providers/ai"
	"context"
	"fmt"
	"net/http"
	"testing"

	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/providerfail"
	"backend/internal/pkg/rating"
)

type localRetailPrices struct {
	plans    map[string]rating.Version
	attempts []rating.Attempt
}

func (s *localRetailPrices) ResolveRetail(_ context.Context, subject string, fallback rating.Version, _ rating.Specification) (rating.Version, error) {
	if v, ok := s.plans[subject]; ok {
		return v, nil
	}
	return fallback, nil
}
func (s *localRetailPrices) RecordAttempt(_ context.Context, _ int64, a rating.Attempt) error {
	s.attempts = append(s.attempts, a)
	return nil
}
func publishedPlan(t *testing.T, subject, scope, kind, mode, unit string) rating.Version {
	t.Helper()
	v, e := rating.BuildTemplate(rating.Template{Mode: mode, UnitPrice: unit, InputPrice: unit, OutputPrice: unit}, subject, scope, kind)
	if e != nil {
		t.Fatal(e)
	}
	return v
}

// 两条渠道原价不同，统一组价接受后不随候选或后台调价改变；失败尝试只进成本证据。
func TestUnifiedRetailFallbackKeepsAcceptedPriceAndAttemptFacts(t *testing.T) {
	s, g := routeFixture(t)
	s.imageModels.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "0.2"}}
	s.imageModels.managed[1].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "8"}}
	subject := routeRetailSubject("image", g.Model)
	plan := publishedPlan(t, subject, "retail", "image", "per_request", "0.7")
	cost := publishedPlan(t, "cost:image:a:"+g.Model, "cost", "image", "per_token", "1")
	source := &localRetailPrices{plans: map[string]rating.Version{subject: plan, cost.Subject: cost}}
	s.retailPricing = source
	ctx := rating.WithOperation(testWorkflowContext(), "operation-one")
	a, e := s.acceptRetailRoute(ctx, "image", g.Model)
	if e != nil {
		t.Fatal(e)
	}
	defer a.release()
	quote, e := quoteUsage(ctx, "invocation-one", a.targets[0].Price, rating.Specification{"resolution": "1K"}, -1, -1, 0)
	if e != nil {
		t.Fatal(e)
	}
	ctx = withBillingQuote(withAdmission(ctx, a), quote)
	var receipts []meter.Usage
	ctx = meter.WithObserver(ctx, func(u meter.Usage) error { receipts = append(receipts, u); return nil })
	e = s.executeRoute(ctx, "image", g.Model, func(c context.Context, p routeTarget) error {
		if p.ID == "a" {
			if err := meter.Observe(c, meter.Usage{Status: "failed", InputTokens: priceCount(20), OutputTokens: priceCount(5)}); err != nil {
				return err
			}
			return providerfail.HTTP(401, true)
		}
		source.plans[subject] = publishedPlan(t, subject, "retail", "image", "per_request", "9")
		return meter.Observe(c, meter.Usage{Status: "succeeded", TaskID: "original-task", InputTokens: priceCount(2), OutputTokens: priceCount(3)})
	})
	if e != nil || len(receipts) != 1 || receipts[0].ActualCost != "0.700000" {
		t.Fatalf("accepted retail changed: %v %+v", e, receipts)
	}
	if len(source.attempts) != 4 {
		t.Fatalf("missing intent/final checkpoints: %+v", source.attempts)
	}
	failed, success := source.attempts[1], source.attempts[3]
	if failed.Status != "failed" || success.Status != "succeeded" || failed.ID == success.ID || failed.InvocationID != "invocation-one" || failed.OperationID != "operation-one" {
		t.Fatalf("bad attempt identity: %+v %+v", failed, success)
	}
	if failed.Cost == nil || failed.Cost.Status != "estimated" || failed.Cost.EstimatedMicros == nil || *failed.Cost.EstimatedMicros != 25 || failed.Cost.ActualMicros != nil {
		t.Fatalf("failed consumption not preserved as estimated cost: %+v", failed)
	}
	if receipts[0].Billing == nil || receipts[0].Billing.AttemptID != success.ID {
		t.Fatal("wrong attempt selected for retail", receipts[0].Billing)
	}
}

// 有效工具调用即使没有正文，也是一轮成功调用；下一次续轮沿用本次发送冻结的价目。
func TestUnifiedAgentToolSuccessAndSendPriceSnapshot(t *testing.T) {
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call-one\",\"type\":\"function\",\"function\":{\"name\":\"docs.search\",\"arguments\":\"{\\\"query\\\":\\\"画布\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}],\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":3}}\n\ndata: [DONE]\n\n")
	})
	ref := routeRetailSubject("text", g.Model)
	source := &localRetailPrices{plans: map[string]rating.Version{ref: publishedPlan(t, ref, "retail", "text", "per_request", "0.2")}}
	s.retailPricing = source
	s.textProviders.managed[0].ModelExecutionSettings = map[string]ai.ExecutionSettings{g.Model: {MaxOutputTokens: 64}}
	_, mux := textWallet(t, s, "1")
	enableUsage(t, s)
	m := &Module{svc: s}
	ctx := rating.WithOperation(testWorkflowContext(), "agent-send-one")
	req := chat.Request{Messages: []chat.Message{{Role: "user", Content: "查文档"}}, Tools: []chat.Tool{{Name: "docs.search", Input: []byte(`{"type":"object"}`)}}}
	first, e := m.AgentStream(ctx, ref, req, 1000000, func(chat.Event) {})
	if e != nil || len(first.Message.Calls) != 1 || first.CostMicros != 200000 {
		t.Fatalf("tool success was not billable: %+v %v", first, e)
	}
	source.plans[ref] = publishedPlan(t, ref, "retail", "text", "per_request", "0.9")
	ctx = chat.WithPriceSnapshots(ctx, first.PriceSnapshots)
	second, e := m.AgentStream(ctx, ref, req, 800000, func(chat.Event) {})
	if e != nil || second.CostMicros != 200000 {
		t.Fatalf("send snapshot changed: %+v %v", second, e)
	}
	if state := textWalletState(t, mux); state.Balance != "0.600000" || len(state.Charges) != 2 {
		t.Fatal(state)
	}
	if first.Billing.OperationID != second.Billing.OperationID || first.Billing.InvocationID == second.Billing.InvocationID {
		t.Fatal("operation/invocation identity lost", first.Billing, second.Billing)
	}
}

func TestUnifiedOfferingsDoNotChooseLegacyCandidatePrice(t *testing.T) {
	s, g := routeFixture(t)
	for i, value := range []string{"0.2", "0.8"} {
		s.imageModels.managed[i].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: value}}
	}
	list, e := (&Module{svc: s}).BillingOfferings(testWorkflowContext())
	if e != nil {
		t.Fatal(e)
	}
	for _, o := range list {
		if o.Subject == routeRetailSubject("image", g.Model) {
			if o.Legacy != nil || o.Compatibility != "legacy_candidates_differ" {
				t.Fatalf("commercial price invented: %+v", o)
			}
			return
		}
	}
	t.Fatal("missing outward offering")
}

func TestUnifiedPublishedTokenTariffRejectsCandidateWithoutReliableTokens(t *testing.T) {
	s, g := routeFixture(t)
	for i := range s.imageModels.managed {
		s.imageModels.managed[i].Protocol = imagegen.ProtocolTasks
	}
	ref := routeRetailSubject("image", g.Model)
	s.retailPricing = &localRetailPrices{plans: map[string]rating.Version{ref: publishedPlan(t, ref, "retail", "image", "per_token", "1")}}
	accepted, e := s.acceptRetailRoute(testWorkflowContext(), "image", g.Model)
	if e != nil {
		t.Fatal(e)
	}
	accepted.release()
	s.imageModels.managed[1].Protocol = imagegen.ProtocolXuetian
	if e = s.validateRoutePricing(testWorkflowContext(), g); e == nil {
		t.Fatal("route edit allows a candidate without required token receipts")
	}
	if accepted, e = s.acceptRetailRoute(testWorkflowContext(), "image", g.Model); e == nil {
		accepted.release()
		t.Fatal("admission accepts incompatible published price")
	}
}

func TestUnifiedQueuedRunPersistsAcceptedTariffBeforeExecution(t *testing.T) {
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) { admissionTextResponse(w) })
	ref := routeRetailSubject("text", g.Model)
	plan := publishedPlan(t, ref, "retail", "text", "per_request", "0.2")
	source := &localRetailPrices{plans: map[string]rating.Version{ref: plan}}
	s.retailPricing = source
	textWallet(t, s, "1")
	ctx := testWorkflowContext()
	release, e := s.slots.acquire(ctx, 1, "")
	if e != nil {
		t.Fatal(e)
	}
	wf := admissionWorkflow(t, s, []NodeDTO{{ID: "n", Title: "queued text", Model: ref, Input: "input"}}, nil)
	runID, e := s.StartRun(ctx, wf, "n", "single")
	if e != nil {
		release()
		t.Fatal(e)
	}
	stored, e := s.repo.Load(ctx, wf)
	if e != nil || stored.AcceptedRuns[runID].ID == "" {
		release()
		t.Fatal("accepted run has no durable price checkpoint", e)
	}
	admitted := stored.AcceptedRuns[runID]
	accepted := admitted.AcceptedBilling["n"]["admission-text"]
	if accepted.ID != plan.ID || len(admitted.FrozenExecution["n"]) == 0 {
		release()
		t.Fatalf("missing accepted price/execution: %+v", admitted)
	}
	source.plans[ref] = publishedPlan(t, ref, "retail", "text", "per_request", "0.9")
	release()
	run := waitRunEnd(t, s, wf, runID)
	if run.States["n"].Usage == nil || run.States["n"].Usage.ActualCost != "0.200000" {
		t.Fatal("queued task repriced", run.States["n"].Usage)
	}
}

func TestUnifiedDB1PublishedFreePlanNeedsNoLegacyPriceAndKeepsJobSnapshot(t *testing.T) {
	s, admin, devices, b := poolFixture(t, 1, 3)
	subject := "browser:pool:seedance-2.0-fast"
	plan := publishedPlan(t, subject, "retail", "browser_pool", "per_request", "0")
	source := &localRetailPrices{plans: map[string]rating.Version{subject: plan}}
	s.retailPricing = source
	settings, e := s.BrowserPool(admin)
	if e != nil {
		t.Fatal(e)
	}
	settings.Prices = map[string]string{}
	if settings, e = s.SaveBrowserPool(admin, settings.BrowserPoolSettings); e != nil {
		t.Fatal("published plan did not satisfy DB1 admission", e)
	}
	if settings.PriceDescriptions["seedance-2.0-fast"].Status != "free" {
		t.Fatal(settings.PriceDescriptions)
	}
	s.assetSink = &poolAssets{image: videoReferenceImageFixture(t, "png")}
	_, id := browserWorkflow(t, s, testWorkflowContext(), "pool")
	stored, e := s.browserVideos.Load(testWorkflowContext(), 0)
	if e != nil {
		t.Fatal(e)
	}
	if stored.Jobs[0].Billing.Plan == nil || stored.Jobs[0].Billing.Plan.ID != plan.ID {
		t.Fatal("DB1 accepted plan not durable", stored.Jobs[0].Billing)
	}
	source.plans[subject] = publishedPlan(t, subject, "retail", "browser_pool", "per_request", "9")
	_, workerCtx := poolClaim(t, s, devices[0]["token"])
	for _, phase := range []string{"submitting", "accepted", "downloading"} {
		poolEvent(t, s, workerCtx, devices[0]["token"], id, phase, "")
	}
	mp4 := append([]byte{0, 0, 0, 24}, []byte("ftypisom00000000")...)
	if e = s.CompleteBrowserVideo(workerCtx, devices[0]["token"], id, mp4); e != nil {
		t.Fatal(e)
	}
	if charge, ok := b.charged[id]; !ok || charge.ActualCost != "0.000000" || charge.Billing == nil || charge.Billing.Quote.Version.ID != plan.ID {
		t.Fatal("DB1 original free tariff lost", b.charged)
	}
}
