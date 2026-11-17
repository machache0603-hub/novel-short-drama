package app

import (
	"backend/internal/pkg/chat"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sync/atomic"
	"testing"
)

func TestAgentStreamBillingAndCeiling(t *testing.T) {
	for _, scenario := range []string{"settled", "missing-usage", "no-price", "ceiling"} {
		t.Run(scenario, func(t *testing.T) {
			var calls atomic.Int32
			s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				var request map[string]json.RawMessage
				_ = json.NewDecoder(r.Body).Decode(&request)
				if string(request["max_completion_tokens"]) != "64" {
					t.Error("output setting", string(request["max_completion_tokens"]))
				}
				fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"回答\"}}]}\n\n")
				if scenario != "missing-usage" {
					fmt.Fprint(w, "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":3,\"total_tokens\":5}}\n\n")
				}
				fmt.Fprint(w, "data: [DONE]\n\n")
			})
			s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2", MaxOutputTokens: 64, OutputTokenParameter: "max_completion_tokens"}}
			if scenario == "no-price" {
				s.textProviders.managed[0].Prices = nil
			}
			_, mux := textWallet(t, s, "10")
			enableUsage(t, s)
			module := &Module{svc: s}
			ceiling := int64(1000000)
			if scenario == "ceiling" {
				ceiling = 1
			}
			result, err := module.AgentStream(testWorkflowContext(), "route-text:"+g.Model, chat.Request{System: "system", Messages: []chat.Message{{Role: "user", Content: "question"}}, Tools: []chat.Tool{{Name: "docs.search", Input: json.RawMessage(`{"type":"object"}`)}}}, ceiling, func(chat.Event) {})
			state := textWalletState(t, mux)
			if scenario == "no-price" || scenario == "ceiling" {
				if err == nil || calls.Load() != 0 || len(state.Charges) != 0 {
					t.Fatal("unfunded external call", err, calls.Load(), state)
				}
				return
			}
			if err != nil || calls.Load() != 1 {
				t.Fatal(err, calls.Load())
			}
			if scenario == "settled" {
				if state.Balance != "9.999992" || result.CostMicros != 8 || result.Pending {
					t.Fatalf("%+v %+v", state, result)
				}
			} else if state.Held == "0.000000" || !result.Pending || result.CostMicros <= 0 {
				t.Fatalf("unmeasured usage lost hold %+v %+v", state, result)
			}
			records := usageList(t, s)
			if len(records) != 1 || records[0].Kind != "agent" {
				t.Fatal(records)
			}
		})
	}
}
func TestAgentCatalogToolsOverride(t *testing.T) {
	s, g := admissionRunFixture(t, func(http.ResponseWriter, *http.Request) {})
	disabled := false
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2", SupportsTools: &disabled}}
	models, err := (&Module{svc: s}).AgentModels(testWorkflowContext())
	if err != nil || len(models) == 0 || models[0].Capabilities.Tools {
		t.Fatal(models, err)
	}
	if _, err = (&Module{svc: s}).AgentCanvas(context.Background(), "missing"); err == nil {
		t.Fatal("unowned canvas accepted")
	}
}
