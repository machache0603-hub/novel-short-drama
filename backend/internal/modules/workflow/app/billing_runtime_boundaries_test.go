package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestActualRuntimeUnknownTokenImageZeroBudgetNeverCallsProvider(t *testing.T) {
	s, _ := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
	ledger, mux := realRuntimeFixture(t, s, "0")
	ref := routeRetailSubject("image", "gpt-image-2")
	publishRuntimePlan(t, ledger, publishedPlan(t, ref, "retail", "image", "per_token", "1"))
	var calls atomic.Int32
	s.imageFactory = func(string, string) (imagegen.Generator, error) {
		return submissionTestGenerator{func(context.Context) (imagegen.MediaDTO, error) { calls.Add(1); return imagegen.MediaDTO{}, nil }}, nil
	}
	wf, node := makeSubmissionNode(t, s)
	if e := s.GenerateImage(testWorkflowContext(), wf, node); e == nil {
		t.Fatal("unknown paid quantity authorized against zero budget")
	}
	if calls.Load() != 0 {
		t.Fatal("unfunded paid request reached provider")
	}
	if state := textWalletState(t, mux); state.Balance != "0.000000" || len(state.Charges) != 0 {
		t.Fatal(state)
	}
}

func TestActualRuntimeTextFallbackDebitsOneLogicalInvocation(t *testing.T) {
	var firstCalls, secondCalls atomic.Int32
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) {
		firstCalls.Add(1)
		w.WriteHeader(http.StatusUnauthorized)
		fmt.Fprint(w, `{"error":{"message":"fixture rejection"}}`)
	})
	second := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		secondCalls.Add(1)
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":3}}\n\ndata: [DONE]\n\n")
	}))
	defer second.Close()
	p := s.textProviders.managed[0]
	p.ID, p.Name, p.Base = "second-text", "second fixture", second.URL+"/v1"
	s.textProviders.managed = append(s.textProviders.managed, p)
	s.textProviders.syncModelsLocked()
	g.Members = append(g.Members, routeMember{Provider: p.ID, Priority: 20})
	var e error
	g, e = s.routes.Save(testWorkflowContext(), g)
	if e != nil {
		t.Fatal(e)
	}
	ledger, mux := realRuntimeFixture(t, s, "10")
	ref := routeRetailSubject("text", g.Model)
	publishRuntimePlan(t, ledger, publishedPlan(t, ref, "retail", "text", "per_request", "0.3"))
	enableUsage(t, s)
	result, e := (&Module{svc: s}).AgentStream(testWorkflowContext(), ref, chat.Request{Messages: []chat.Message{{Role: "user", Content: "fixture"}}}, 1000000, func(chat.Event) {})
	if e != nil || result.CostMicros != 300000 || result.Pending || firstCalls.Load() != 1 || secondCalls.Load() != 1 {
		t.Fatalf("fallback wrongly billed: %+v calls=%d/%d err=%v", result, firstCalls.Load(), secondCalls.Load(), e)
	}
	if state := textWalletState(t, mux); state.Balance != "9.700000" || len(state.Charges) != 0 {
		t.Fatal("duplicate or legacy wallet charge", state)
	}
	records, e := ledger.Service().Records(testWorkflowContext(), 1)
	if e != nil || len(records) != 1 || records[0].Settlement.Status != "settled" {
		t.Fatal(records, e)
	}
}

func TestActualRuntimeAgentToolContinuationKeepsSendSnapshotAndSeparateInvocations(t *testing.T) {
	var calls atomic.Int32
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) == 1 {
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"docs-call\",\"type\":\"function\",\"function\":{\"name\":\"docs.search\",\"arguments\":\"{\\\"query\\\":\\\"画布\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}],\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":3}}\n\ndata: [DONE]\n\n")
			return
		}
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"done\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":3}}\n\ndata: [DONE]\n\n")
	})
	ledger, mux := realRuntimeFixture(t, s, "10")
	enableUsage(t, s)
	ref := routeRetailSubject("text", g.Model)
	original := publishRuntimePlan(t, ledger, publishedPlan(t, ref, "retail", "text", "per_request", "0.2"))
	ctx := rating.WithOperation(testWorkflowContext(), "agent-send-runtime")
	req := chat.Request{Messages: []chat.Message{{Role: "user", Content: "query"}}, Tools: []chat.Tool{{Name: "docs.search", Input: []byte(`{"type":"object"}`)}}}
	m := &Module{svc: s}
	first, e := m.AgentStream(ctx, ref, req, 1000000, func(chat.Event) {})
	if e != nil || len(first.Message.Calls) != 1 || first.CostMicros != 200000 {
		t.Fatal("tool-only response is not a successful invocation", first, e)
	}
	publishRuntimePlan(t, ledger, publishedPlan(t, ref, "retail", "text", "per_request", "0.5"))
	continued := chat.WithPriceSnapshots(ctx, first.PriceSnapshots)
	req.Messages = append(req.Messages, first.Message, chat.Message{Role: "tool", CallID: "docs-call", Content: `{"sections":[]}`})
	second, e := m.AgentStream(continued, ref, req, 800000, func(chat.Event) {})
	if e != nil || second.CostMicros != 200000 {
		t.Fatal("tool continuation repriced", second, e)
	}
	if second.Billing.OperationID != first.Billing.OperationID || second.Billing.InvocationID == first.Billing.InvocationID || second.Billing.Quote.Version.ID != original.ID {
		t.Fatal("operation/invocation/version mismatch", first.Billing, second.Billing)
	}
	third, e := m.AgentStream(rating.WithOperation(testWorkflowContext(), "next-user-send"), ref, req, 600000, func(chat.Event) {})
	if e != nil || third.CostMicros != 500000 {
		t.Fatal("next send did not use published price", third, e)
	}
	if state := textWalletState(t, mux); state.Balance != "9.100000" || len(state.Charges) != 0 {
		t.Fatal(state)
	}
}

func TestActualRuntimeExternalVideoRetainsAcceptedPrice(t *testing.T) {
	s, g, _, _ := externalFixture(t, videotasks.Protocol, "seedance-2.0-fast")
	ledger, mux := realRuntimeFixture(t, s, "10")
	ref := routeRetailSubject("video", g.Model)
	original := publishRuntimePlan(t, ledger, publishedPlan(t, ref, "retail", "video", "per_second", "0.2"))
	var calls atomic.Int32
	prepared, e := s.prepareExternalVideo(testWorkflowContext(), ref, externalRequest(), externalFactory(func(ctx context.Context, _ videoRequest) (mediaOutput, int, error) {
		calls.Add(1)
		for _, status := range []string{"queued", "running", "succeeded"} {
			if e := meter.Observe(ctx, meter.Usage{TaskID: "same-upstream-video", Status: status}); e != nil {
				return mediaOutput{}, 0, e
			}
		}
		return mediaOutput{Mime: "video/mp4", Data: []byte("mp4 fixture")}, 0, nil
	}))
	if e != nil {
		t.Fatal(e)
	}
	if prepared.Billing == nil || prepared.Billing.Quote.Version.ID != original.ID || len(prepared.FrozenExecution) == 0 {
		prepared.Release()
		t.Fatal("external acceptance lacks durable snapshot")
	}
	publishRuntimePlan(t, ledger, publishedPlan(t, ref, "retail", "video", "per_second", "0.9"))
	if _, e = prepared.Run(testWorkflowContext(), nil); e != nil {
		t.Fatal(e)
	}
	if calls.Load() != 1 {
		t.Fatal("external operation dispatched multiple times")
	}
	if state := textWalletState(t, mux); state.Balance != "9.000000" || len(state.Charges) != 0 {
		t.Fatal(state)
	}
	records, e := ledger.Service().Records(testWorkflowContext(), 1)
	if e != nil || len(records) != 1 || records[0].Settlement.Quote.Version.ID != original.ID || records[0].Settlement.Status != "settled" {
		t.Fatal(records, e)
	}
}
