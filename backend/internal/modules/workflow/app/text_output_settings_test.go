package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"backend/internal/modules/workflow/providers/ai"
)

func assertTextOutputWire(t *testing.T, r *http.Request, parameter string, limit int) {
	t.Helper()
	var body map[string]any
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		t.Error(err)
		return
	}
	for _, key := range []string{"max_tokens", "max_completion_tokens"} {
		value, exists := body[key]
		if key == parameter {
			if value != float64(limit) {
				t.Errorf("wire %s=%v want %d", key, value, limit)
			}
		} else if exists {
			t.Errorf("unexpected wire field %s=%v", key, value)
		}
	}
}

func TestTextOutputSettingsMatchQuoteAndWire(t *testing.T) {
	for _, direct := range []bool{false, true} {
		for _, config := range []struct {
			limit     int
			parameter string
		}{{0, ""}, {2048, "max_tokens"}, {512, "max_completion_tokens"}} {
			t.Run(fmt.Sprint(direct, "/", config.limit, "/", config.parameter), func(t *testing.T) {
				limit, parameter := config.limit, config.parameter
				if limit == 0 {
					limit = 1024
				}
				if parameter == "" {
					parameter = "max_tokens"
				}
				var mux *http.ServeMux
				var calls atomic.Int32
				s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
					calls.Add(1)
					assertTextOutputWire(t, r, parameter, limit)
					state := textWalletState(t, mux)
					// Input price is zero, so the entire live hold must match the wire cap.
					if want := fmt.Sprintf("%.6f", float64(limit)/1e6); state.Held != want {
						t.Errorf("hold=%s wire quote=%s", state.Held, want)
					}
					admissionTextResponse(w)
				})
				s.textMaxOutputTokens = 1024
				s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "0", OutputPrice: "1", MaxOutputTokens: config.limit, OutputTokenParameter: config.parameter}}
				_, mux = textWallet(t, s, "1")
				var err error
				if direct {
					p := s.textProviders.managed[0]
					_, _, err = (billedText{s: s, provider: ai.NewHTTPProvider(p.Base, p.Key, g.Model)}).Generate(testWorkflowContext(), "system", "input")
				} else {
					_, err = s.Assist(testWorkflowContext(), AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"})
				}
				state := textWalletState(t, mux)
				if err != nil || calls.Load() != 1 || state.Held != "0.000000" || state.Balance != "0.999997" {
					t.Fatalf("%v calls=%d wallet=%+v", err, calls.Load(), state)
				}
			})
		}
	}
}

func TestTextFailoverUsesEachCandidatesOutputSettings(t *testing.T) {
	var mux *http.ServeMux
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
		assertTextOutputWire(t, r, "max_tokens", 64)
		if state := textWalletState(t, mux); state.Held != "0.000064" {
			t.Error(state)
		}
		w.WriteHeader(429)
	})
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "0", OutputPrice: "1", MaxOutputTokens: 64}}
	var calls atomic.Int32
	second := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		assertTextOutputWire(t, r, "max_completion_tokens", 128)
		if state := textWalletState(t, mux); state.Held != "0.000256" {
			t.Error(state)
		}
		admissionTextResponse(w)
	}))
	defer second.Close()
	s.textProviders.managed = append(s.textProviders.managed, managedTextProvider{ID: "second", Name: "second", Enabled: true, Base: second.URL + "/v1", Key: "fixture", Models: []string{g.Model}, Prices: map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "0", OutputPrice: "2", MaxOutputTokens: 128, OutputTokenParameter: "max_completion_tokens"}}})
	s.textProviders.syncModelsLocked()
	g.Members = append(g.Members, routeMember{Provider: "second", Priority: 20})
	if _, err := s.routes.Save(context.Background(), g); err != nil {
		t.Fatal(err)
	}
	_, mux = textWallet(t, s, "0.1")
	if _, err := s.Assist(testWorkflowContext(), AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"}); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 1 {
		t.Fatal(calls.Load())
	}
}

func TestTextOutputRejectsInvalidProtocolSettings(t *testing.T) {
	s := newTestService(t)
	price := modelPrice{Mode: "per_token", InputPrice: "1", OutputPrice: "2", MaxOutputTokens: 1024, OutputTokenParameter: "max_completion_tokens"}
	target := routeTarget{Base: "https://api.anthropic.com", Price: &price}
	if _, err := s.textTargetContext(context.Background(), target); err == nil {
		t.Fatal("Anthropic accepted completion parameter")
	}
	row := accountPricingRows(context.Background(), pricingAccount{Protocol: "text", Base: target.Base, Models: []string{"claude"}})[0]
	if validateModelPricingRow(price, row) == nil {
		t.Fatal("admin accepted unsupported protocol setting")
	}
	if validateModelPricingRow(price, modelPricingRow{Mode: "per_token"}) == nil {
		t.Fatal("media pricing accepted text settings")
	}
	price.OutputTokenParameter = "max_tokens"
	ctx, err := s.textTargetContext(context.Background(), target)
	if err != nil || ai.MaxOutputTokens(ctx, target.Base) != 1024 {
		t.Fatalf("%v: wrong Anthropic override", err)
	}
}
