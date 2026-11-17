package main

import (
	"backend/internal/modules/billing"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRejectedReserveDoesNotOccupyRealWalletAfterTopup(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	w := fundedWallet(t, root)
	ledger, e := billing.New(root, nil, w, compositionInventory{}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if e != nil {
		t.Fatal(e)
	}
	runtime := ledger.Runtime(legacyWallet{w})
	v, e := rating.BuildTemplate(rating.Template{Mode: "per_request", UnitPrice: "21"}, "route-image:model", "retail", "image")
	if e != nil {
		t.Fatal(e)
	}
	q, e := rating.MakeQuote(v, nil, map[string]int64{rating.InvocationCount: 1}, 21000000)
	if e != nil {
		t.Fatal(e)
	}
	b := &rating.Settlement{OperationID: "rejected", InvocationID: "rejected", Payer: "site", Purpose: "user", Quote: &q}
	if e = runtime.BeginQuoted(ctx, 1, "rejected", "预留拒绝", meter.Usage{Billing: b}); e == nil {
		t.Fatal("insufficient reserve accepted")
	}
	record, e := ledger.Service().Record(ctx, 1, "rejected")
	if e != nil || record.Settlement.Status != "rejected" || record.PendingActions != 0 {
		t.Fatal(record, e)
	}
	mux := http.NewServeMux()
	w.RegisterRoutes(mux)
	request := httptest.NewRequest("POST", "/api/admin/users/1/wallet", strings.NewReader(`{"amount":"20","reason":"隔离充值","requestId":"billing-topup-after-rejection"}`))
	request = request.WithContext(ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 2, Role: "admin"}))
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	if e = ledger.Service().Replay(ctx); e != nil {
		t.Fatal(e)
	}
	summary, e := w.Summary(ctx, 1)
	if e != nil || summary.Held != "0.000000" || summary.Balance != "40.000000" || summary.Available != "40.000000" {
		t.Fatal(summary, e)
	}
	receipt, e := runtime.Receipt(ctx, 1, "rejected")
	if e != nil || !receipt.Settled || receipt.Status != "not_billed" || receipt.ActualCost != "0.000000" {
		t.Fatal(receipt, e)
	}
}
