package main

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/billing"
	"backend/internal/modules/wallet"
	"backend/internal/modules/workflow"
	"backend/internal/modules/workflow/providers/pricing"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
)

type compositionInventory struct{}

func (compositionInventory) BillingOfferings(context.Context) ([]rating.Offering, error) {
	return nil, nil
}
func fundedWallet(t *testing.T, root string) *wallet.Module {
	t.Helper()
	m, e := wallet.New(root, nil, func(context.Context, int64) error { return nil })
	if e != nil {
		t.Fatal(e)
	}
	mux := http.NewServeMux()
	m.RegisterRoutes(mux)
	req := httptest.NewRequest("POST", "/api/admin/users/1/wallet", strings.NewReader(`{"amount":"20","reason":"隔离测试","requestId":"billing-local-seed"}`))
	req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: 2, Role: "admin"}))
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, req)
	if response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	return m
}
func TestCompositionBillingUsesRealWalletAndAgentPendingReconciliation(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
	root := t.TempDir()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	w := fundedWallet(t, root)
	ledger, e := billing.New(root, nil, w, compositionInventory{}, logger)
	if e != nil {
		t.Fatal(e)
	}
	runtime := ledger.Runtime(legacyWallet{w})
	for _, kind := range []string{"text", "image", "video", "browser_pool", "open_api"} {
		t.Run(kind, func(t *testing.T) {
			modelKind := kind
			if kind == "open_api" {
				modelKind = "video"
			}
			v, e := rating.BuildTemplate(rating.Template{Mode: "per_request", UnitPrice: "0.1"}, "public:"+kind, "retail", modelKind)
			if e != nil {
				t.Fatal(e)
			}
			v.ID = "published-" + kind
			q, e := rating.MakeQuote(v, nil, map[string]int64{rating.InvocationCount: 1}, 100000)
			if e != nil {
				t.Fatal(e)
			}
			id := kind + "-call"
			if kind == "text" {
				id = "text_usage-local"
			}
			q.OperationID, q.InvocationID = "operation-"+kind, id
			b := &rating.Settlement{OperationID: q.OperationID, InvocationID: id, Payer: "site", Purpose: "user", Quote: &q}
			quote := meter.Usage{Status: "pending", Billing: b, EstimatedCost: "0.100000"}
			if e = runtime.BeginQuoted(ctx, 1, id, "本地"+kind, quote); e != nil {
				t.Fatal(e)
			}
			receipt := (pricing.Price{Plan: &v}).Receipt(meter.Usage{Status: "succeeded", Billing: b, TaskID: "receipt-" + kind})
			if e = runtime.Observe(ctx, 1, id, receipt); e != nil {
				t.Fatal(e)
			}
			if e = runtime.Observe(ctx, 1, id, receipt); e != nil {
				t.Fatal(e)
			}
			if e = runtime.Finish(ctx, 1, id); e != nil {
				t.Fatal(e)
			}
			reserved, actual, _, state, e := w.FundsState(ctx, 1, id)
			if e != nil || reserved != 0 || actual != 100000 || state != "settled" {
				t.Fatal(reserved, actual, state, e)
			}
			legacy, e := w.ChargeStates(ctx, 1, []string{id})
			if e != nil || len(legacy) != 0 {
				t.Fatal("new invocation created legacy charge", legacy, e)
			}
		})
	}
	// 空工作流模块只提供使用记录读取，未配置上游、不会访问网络。
	module, e := workflow.New(t.TempDir(), nil, nil, nil, logger, nil, nil, nil, nil, workflow.RunLimitsDTO{PerUser: 2, PerProvider: 2})
	if e != nil {
		t.Fatal(e)
	}
	defer module.CloseImageDeliveries(context.Background())
	engine := agentEngine{module: module, wallet: w, ledger: ledger.Service(), receipts: runtime}
	rows, e := engine.CallBilling(ctx, []string{"usage-local"})
	if e != nil || rows["usage-local"].ChargeStatus != "settled" || rows["usage-local"].ActualMicros == nil || *rows["usage-local"].ActualMicros != 100000 || rows["usage-local"].Billing == nil {
		t.Fatal(rows, e)
	}
	// 重建两个模块后钱包与计费的原身份、原金额均保留，本地恢复不派发上游。
	reloaded, e := wallet.New(root, nil, func(context.Context, int64) error { return nil })
	if e != nil {
		t.Fatal(e)
	}
	next, e := billing.New(root, nil, reloaded, compositionInventory{}, logger)
	if e != nil {
		t.Fatal(e)
	}
	if e = next.Service().Recover(ctx); e != nil {
		t.Fatal(e)
	}
	receipt, e := next.Runtime(legacyWallet{reloaded}).Receipt(ctx, 1, "text_usage-local")
	if e != nil || !receipt.Settled || receipt.ActualCost != "0.100000" {
		t.Fatal(receipt, e)
	}
	summary, e := reloaded.Summary(ctx, 1)
	if e != nil || summary.Balance != "19.500000" || summary.Held != "0.000000" {
		t.Fatal(summary, e)
	}
}
