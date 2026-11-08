package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"backend/internal/modules/wallet"
	"backend/internal/pkg/ctxutil"
)

func textWallet(t *testing.T, s *service, balance string) (*wallet.Module, *http.ServeMux) {
	t.Helper()
	w, err := wallet.New(t.TempDir(), nil, func(context.Context, int64) error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	s.billing = w
	mux := http.NewServeMux()
	w.RegisterRoutes(mux)
	if balance != "0" {
		ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 99, Role: "admin"})
		r := httptest.NewRequest("POST", "/api/admin/users/1/wallet", strings.NewReader(fmt.Sprintf(`{"amount":%q,"reason":"security fixture","requestId":"fixture-text-topup"}`, balance))).WithContext(ctx)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, r)
		if rec.Code != 200 {
			t.Fatal(rec.Body.String())
		}
	}
	return w, mux
}
func textWalletState(t *testing.T, mux *http.ServeMux) wallet.AccountDTO {
	t.Helper()
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/wallet", nil).WithContext(testWorkflowContext()))
	var out struct {
		Data wallet.AccountDTO `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	return out.Data
}

func TestTextNodeAndAssistDebitWalletAndRejectZeroBalance(t *testing.T) {
	for _, kind := range []string{"node", "assist"} {
		for _, funded := range []bool{true, false} {
			t.Run(fmt.Sprint(kind, "/", funded), func(t *testing.T) {
				var calls atomic.Int32
				s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) { calls.Add(1); admissionTextResponse(w) })
				enableUsage(t, s)
				s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "100000", OutputPrice: "100000"}}
				balance := "0"
				if funded {
					balance = "10"
				}
				_, mux := textWallet(t, s, balance)
				ctx := testWorkflowContext()
				ref := "route-text:" + g.Model
				var err error
				if kind == "assist" {
					_, err = s.Assist(ctx, AssistReq{Mode: "polish", Model: ref, Instr: "polish this"})
				} else {
					id := admissionWorkflow(t, s, []NodeDTO{{ID: "n", Title: "Text", Model: ref, Input: "test"}}, nil)
					var runID string
					runID, err = s.StartRun(ctx, id, "n", "single")
					if err == nil {
						run := waitRunEnd(t, s, id, runID)
						if run.States["n"].Status == "error" || run.States["n"].Status == "failed" {
							err = fmt.Errorf("%s", run.States["n"].Error)
						}
					}
				}
				state := textWalletState(t, mux)
				if funded {
					if err != nil || calls.Load() != 1 || state.Balance != "9.500000" || len(state.Charges) != 1 || !state.Charges[0].Usage.Settled {
						t.Fatalf("%v calls=%d wallet=%+v", err, calls.Load(), state)
					}
					if records := usageList(t, s); len(records) != 1 || !records[0].WalletTracked {
						t.Fatal("untracked wallet", records)
					}
				} else if calls.Load() != 0 || state.Balance != "0.000000" {
					t.Fatalf("unfunded upstream call: %d, %v", calls.Load(), err)
				}
			})
		}
	}
}

func TestTextAmbiguousFailureKeepsReviewAndCannotSpendAgain(t *testing.T) {
	var calls atomic.Int32
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.WriteHeader(502)
		_, _ = w.Write([]byte("unknown processing result"))
	})
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2"}}
	_, mux := textWallet(t, s, "10")
	for range 2 {
		if _, err := s.Assist(testWorkflowContext(), AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"}); err == nil {
			t.Fatal("expected failure")
		}
	}
	state := textWalletState(t, mux)
	if calls.Load() != 1 || state.UnpricedReviewCount != 1 || state.Balance != "10.000000" {
		t.Fatalf("ambiguous cost lost: calls=%d %+v", calls.Load(), state)
	}
}

func TestTextDefinitiveRejectionReleasesReservation(t *testing.T) {
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(400) })
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2"}}
	_, mux := textWallet(t, s, "10")
	_, err := s.Assist(testWorkflowContext(), AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"})
	if err == nil {
		t.Fatal("expected rejection")
	}
	state := textWalletState(t, mux)
	if state.Available != "10.000000" || state.UnpricedReviewCount != 0 {
		t.Fatalf("rejection held funds: %+v", state)
	}
}

func TestUserTextModelBypassesPlatformBilling(t *testing.T) {
	s := newTestService(t)
	_, mux := textWallet(t, s, "0")
	p := s.providerFor(testWorkflowContext(), "user:mine")
	if _, billed := p.(billedText); billed {
		t.Fatal("personal model billed")
	}
	if _, _, err := p.Generate(testWorkflowContext(), "", "test"); err != nil {
		t.Fatal(err)
	}
	if state := textWalletState(t, mux); len(state.Charges) != 0 {
		t.Fatal("personal model created wallet charge")
	}
}

func TestTextMissingPriceIsBlockedAndExplicitFreePriceIsAllowed(t *testing.T) {
	for _, free := range []bool{false, true} {
		var calls atomic.Int32
		s, g := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) { calls.Add(1); admissionTextResponse(w) })
		s.textProviders.managed[0].Prices = nil
		if free {
			s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "0", OutputPrice: "0"}}
		}
		balance := "10"
		if free {
			balance = "0"
		}
		_, mux := textWallet(t, s, balance)
		_, err := s.Assist(testWorkflowContext(), AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"})
		state := textWalletState(t, mux)
		if free && (err != nil || calls.Load() != 1 || state.Balance != "0.000000") {
			t.Fatalf("free: %v %+v", err, state)
		}
		if !free && (err == nil || calls.Load() != 0 || state.Available != "10.000000") {
			t.Fatalf("missing price: %v %+v", err, state)
		}
	}
}

func TestConcurrentUnpricedTextCannotSpendReservedBalance(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) == 1 {
			close(started)
		}
		<-release
		admissionTextResponse(w)
	})
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "100000", OutputPrice: "100000"}}
	_, mux := textWallet(t, s, "10")
	request := AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"}
	done := make(chan error, 1)
	go func() { _, err := s.Assist(testWorkflowContext(), request); done <- err }()
	<-started
	_, secondErr := s.Assist(testWorkflowContext(), request)
	close(release)
	firstErr := <-done
	if firstErr != nil || secondErr == nil || calls.Load() != 1 {
		t.Fatalf("first=%v second=%v calls=%d", firstErr, secondErr, calls.Load())
	}
	if state := textWalletState(t, mux); state.Balance != "9.500000" {
		t.Fatalf("%+v", state)
	}
}
