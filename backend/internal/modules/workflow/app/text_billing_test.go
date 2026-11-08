package app

import (
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/modules/wallet"
	imagegen "backend/internal/modules/workflow/internal/task/image"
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
				s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "100", OutputPrice: "100"}}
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
					if err != nil || calls.Load() != 1 || state.Balance != "9.999500" || len(state.Charges) != 1 || !state.Charges[0].Usage.Settled {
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

func TestTextAmbiguousFailureKeepsKnownReviewAndAllowsNextCall(t *testing.T) {
	var calls atomic.Int32
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(502)
			return
		}
		admissionTextResponse(w)
	})
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2"}}
	_, mux := textWallet(t, s, "10")
	req := AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"}
	if _, err := s.Assist(testWorkflowContext(), req); err == nil {
		t.Fatal("expected ambiguous failure")
	}
	state := textWalletState(t, mux)
	if state.UnpricedReviewCount != 0 || state.Held == "0.000000" || state.Available == "0.000000" || state.Balance != "10.000000" || state.Charges[0].Usage.Status != "待核对" {
		t.Fatalf("lost bounded hold: %+v", state)
	}
	if _, err := s.Assist(testWorkflowContext(), req); err != nil {
		t.Fatal("review blocked known quote", err)
	}
	state = textWalletState(t, mux)
	if calls.Load() != 2 || state.Balance != "9.999992" || len(state.Charges) != 2 {
		t.Fatalf("calls=%d %+v", calls.Load(), state)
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

func TestConcurrentQuotedTextAndMediaCanReserveAvailableBalance(t *testing.T) {
	started, release := make(chan struct{}, 2), make(chan struct{})
	var calls atomic.Int32
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			MaxTokens int `json:"max_tokens"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body.MaxTokens != 8192 {
			t.Errorf("wire limit: %d", body.MaxTokens)
		}
		calls.Add(1)
		started <- struct{}{}
		<-release
		admissionTextResponse(w)
	})
	s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 8, PerProvider: 4})
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "100", OutputPrice: "100"}}
	w, mux := textWallet(t, s, "10")
	request := AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"}
	done := make(chan error, 2)
	for range 2 {
		go func() { _, err := s.Assist(testWorkflowContext(), request); done <- err }()
	}
	for range 2 {
		select {
		case <-started:
		case <-time.After(5 * time.Second):
			close(release)
			t.Fatal("affordable requests could not run concurrently")
		}
	}
	state := textWalletState(t, mux)
	if state.Available == "0.000000" || len(state.Charges) != 2 {
		close(release)
		t.Fatalf("whole balance locked: %+v", state)
	}
	// Exercise the same application quote admission used by image submissions.
	mediaErr := s.beginImageBilling(testWorkflowContext(), 1, "parallel-image", "image", meter.Usage{EstimatedCost: "1", Status: "pending"})
	overBudget := w.BeginQuoted(testWorkflowContext(), 1, "overspend", "video", meter.Usage{EstimatedCost: "9", Status: "pending"})
	close(release)
	if mediaErr != nil || overBudget == nil {
		t.Fatalf("media=%v overspend=%v", mediaErr, overBudget)
	}
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if calls.Load() != 2 {
		t.Fatal(calls.Load())
	}
	if state = textWalletState(t, mux); state.Balance != "9.999000" || state.Held != "1.000000" {
		t.Fatalf("%+v", state)
	}
}

func TestTextMissingOrExcessUsageKeepsBoundedQuote(t *testing.T) {
	for _, usage := range []string{"", `,"usage":{"prompt_tokens":99999999,"completion_tokens":3}`} {
		s, g := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"ok"}}]` + usage + `}`))
		})
		s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2"}}
		_, mux := textWallet(t, s, "10")
		for range 2 {
			if _, err := s.Assist(testWorkflowContext(), AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"}); err != nil {
				t.Fatal(err)
			}
		}
		state := textWalletState(t, mux)
		if state.Balance != "10.000000" || state.Available == "0.000000" || state.Held == "0.000000" || state.UnpricedReviewCount != 0 || len(state.Charges) != 2 {
			t.Fatalf("%+v", state)
		}
		for _, c := range state.Charges {
			if c.Usage.EstimatedCost == "" || c.Usage.Settled || c.Usage.Status != "待核对" {
				t.Fatal(c)
			}
		}
	}
}

func TestTextQuoteRoundsUpAndDoesNotPretendToBeUsage(t *testing.T) {
	q, err := textPriceQuote(&modelPrice{Mode: "per_token", InputPrice: "0.000001", OutputPrice: "0.000001"}, 1, 1)
	if err != nil || q.EstimatedCost != "0.000001" || q.InputTokens != nil || q.OutputTokens != nil || q.Settled {
		t.Fatal(q, err)
	}
}

func TestTextRunningDoesNotBlockImageGeneration(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	finish := func() { once.Do(func() { close(release) }) }
	defer finish()
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) { close(started); <-release; admissionTextResponse(w) })
	s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 8, PerProvider: 4})
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2"}}
	im, _ := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
	s.imageModels, s.imageFactory, s.assets, s.assetSink = im.imageModels, im.imageFactory, im.assets, im.assetSink
	if _, err := s.routes.Save(context.Background(), im.routes.Groups[0]); err != nil {
		t.Fatal(err)
	}
	_, mux := textWallet(t, s, "10")
	wf, node := makeSubmissionNode(t, s)
	done := make(chan error, 1)
	go func() {
		_, err := s.Assist(testWorkflowContext(), AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"})
		done <- err
	}()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("text did not start")
	}
	if err := s.GenerateImage(testWorkflowContext(), wf, node); err != nil {
		t.Fatal("text blocks image submission", err)
	}
	result := waitDelivered(t, s, wf, node)
	if result.ImageGeneration.Usage.ActualCost != "0.123456" {
		t.Fatal(result.ImageGeneration)
	}
	finish()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	state := textWalletState(t, mux)
	if len(state.Charges) != 2 || state.Balance != "9.876536" || state.Held != "0.000000" {
		t.Fatal(state)
	}
}

func TestTextFailoverRequotesBeforeCallingNextProvider(t *testing.T) {
	for _, affordable := range []bool{true, false} {
		s, g := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(429) })
		s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "1"}}
		var calls atomic.Int32
		second := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { calls.Add(1); admissionTextResponse(w) }))
		defer second.Close()
		rate := "2"
		if !affordable {
			rate = "100"
		}
		s.textProviders.managed = append(s.textProviders.managed, managedTextProvider{ID: "second", Name: "second", Enabled: true, Base: second.URL + "/v1", Key: "fixture", Models: []string{g.Model}, Prices: map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: rate, OutputPrice: rate}}})
		s.textProviders.syncModelsLocked()
		g.Members = append(g.Members, routeMember{Provider: "second", Priority: 20})
		if _, err := s.routes.Save(context.Background(), g); err != nil {
			t.Fatal(err)
		}
		_, mux := textWallet(t, s, "0.1")
		_, err := s.Assist(testWorkflowContext(), AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"})
		state := textWalletState(t, mux)
		if affordable {
			if err != nil || calls.Load() != 1 || state.Balance != "0.099990" || state.Charges[0].Usage.OutputPrice != "2" {
				t.Fatalf("%v calls=%d %+v", err, calls.Load(), state)
			}
		} else if err == nil || calls.Load() != 0 || state.Available != "0.100000" {
			t.Fatalf("overspend %v calls=%d %+v", err, calls.Load(), state)
		}
	}
}

func TestTextCancellationKeepsQuoteWithoutRetryOrGlobalBlock(t *testing.T) {
	started := make(chan struct{})
	serverRelease := make(chan struct{})
	defer close(serverRelease)
	var calls atomic.Int32
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			close(started)
			<-serverRelease
			return
		}
		admissionTextResponse(w)
	})
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2"}}
	_, mux := textWallet(t, s, "10")
	ctx, cancel := context.WithCancel(testWorkflowContext())
	defer cancel()
	done := make(chan error, 1)
	req := AssistReq{Mode: "polish", Model: "route-text:" + g.Model, Instr: "test"}
	go func() { _, err := s.Assist(ctx, req); done <- err }()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("text did not start")
	}
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("missing cancellation")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("cancel did not finish")
	}
	state := textWalletState(t, mux)
	if calls.Load() != 1 || state.Held == "0.000000" || state.UnpricedReviewCount != 0 || state.Available == "0.000000" {
		t.Fatal(state, calls.Load())
	}
	if _, err := s.Assist(testWorkflowContext(), req); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 2 {
		t.Fatal("unexpected retry", calls.Load())
	}
}
