package main

import (
	"backend/internal/modules/billing"
	"backend/internal/modules/workflow/providers/pricing"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"
)

func TestLongBillingIdentityUsesBoundedWalletKeys(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	w := fundedWallet(t, root)
	ledger, e := billing.New(root, nil, w, compositionInventory{}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if e != nil {
		t.Fatal(e)
	}
	runtime := ledger.Runtime(legacyWallet{w})
	v, e := rating.BuildTemplate(rating.Template{Mode: "per_request", UnitPrice: "0.1"}, "route-image:model", "retail", "image")
	if e != nil {
		t.Fatal(e)
	}
	q, e := rating.MakeQuote(v, nil, map[string]int64{rating.InvocationCount: 1}, 100000)
	if e != nil {
		t.Fatal(e)
	}
	id := strings.Repeat("a", 240)
	b := &rating.Settlement{OperationID: id, InvocationID: id, Payer: "site", Purpose: "user", Quote: &q}
	if e = runtime.BeginQuoted(ctx, 1, id, "长业务编号", meter.Usage{Billing: b}); e != nil {
		t.Fatal(e)
	}
	u := (pricing.Price{Plan: &v}).Receipt(meter.Usage{Status: "succeeded", Billing: b})
	if e = runtime.Observe(ctx, 1, id, u); e != nil {
		t.Fatal(e)
	}
	_, debit, _, state, e := w.FundsState(ctx, 1, id)
	if e != nil || debit != 100000 || state != "settled" {
		t.Fatal(debit, state, e)
	}
}
