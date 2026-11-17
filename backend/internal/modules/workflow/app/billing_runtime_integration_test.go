package app

import (
	"backend/internal/modules/billing"
	"backend/internal/modules/wallet"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
	"context"
	"log/slog"
	"net/http"
	"testing"
)

type fixtureLegacyWallet struct{ *wallet.Module }

func (w fixtureLegacyWallet) LegacyCharge(ctx context.Context, uid int64, id string) (meter.Usage, bool, error) {
	states, e := w.ChargeStates(ctx, uid, []string{id})
	if e != nil {
		return meter.Usage{}, false, e
	}
	state, ok := states[id]
	return state.Usage, ok, nil
}

// 仅测试组合根；生产工作流仍只消费本模块定义的接口，不依赖 billing/wallet 包。
func realRuntimeFixture(t *testing.T, s *service, balance string) (*billing.Module, *http.ServeMux) {
	t.Helper()
	money, mux := textWallet(t, s, balance)
	ledger, e := billing.New(t.TempDir(), nil, money, &Module{svc: s}, slog.Default())
	if e != nil {
		t.Fatal(e)
	}
	s.billing, s.retailPricing = ledger.Runtime(fixtureLegacyWallet{money}), ledger.Service()
	return ledger, mux
}

func publishRuntimePlan(t *testing.T, ledger *billing.Module, plan rating.Version) rating.Version {
	t.Helper()
	ctx := testWorkflowContext()
	current, e := ledger.Service().Price(ctx, plan.Subject)
	if e != nil {
		t.Fatal(e)
	}
	draft, e := ledger.Service().SaveDraft(ctx, plan.Subject, billing.DraftReq{Revision: current.Revision, Draft: plan})
	if e != nil {
		t.Fatal(e)
	}
	published, e := ledger.Service().Publish(ctx, plan.Subject, billing.PublishReq{Revision: draft.Revision})
	if e != nil || published.Published == nil {
		t.Fatal(published, e)
	}
	return *published.Published
}

func TestActualRuntimeImageQueueProgressAndSettledReceipt(t *testing.T) {
	for _, mode := range []string{"per_request", "per_token"} {
		t.Run(mode, func(t *testing.T) {
			s, _ := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
			ledger, mux := realRuntimeFixture(t, s, "10")
			ref := routeRetailSubject("image", "gpt-image-2")
			plan := publishRuntimePlan(t, ledger, publishedPlan(t, ref, "retail", "image", mode, "0.3"))
			calls := 0
			s.imageFactory = func(string, string) (imagegen.Generator, error) {
				return submissionTestGenerator{func(ctx context.Context) (imagegen.MediaDTO, error) {
					calls++
					for _, status := range []string{"queued", "running"} {
						if e := meter.Observe(ctx, meter.Usage{TaskID: "original-image-task", Status: status}); e != nil {
							return imagegen.MediaDTO{}, e
						}
					}
					if e := meter.Observe(ctx, meter.Usage{TaskID: "original-image-task", Status: "succeeded", InputTokens: priceCount(2), OutputTokens: priceCount(3)}); e != nil {
						return imagegen.MediaDTO{}, e
					}
					return imagegen.MediaDTO{Name: "fixture.png", Mime: "image/png", Data: []byte("image")}, nil
				}}, nil
			}
			wf, node := makeSubmissionNode(t, s)
			if e := s.GenerateImage(testWorkflowContext(), wf, node); e != nil {
				t.Fatal(e)
			}
			result := waitImageState(t, s, wf, node, "succeeded")
			if calls != 1 || result.ImageGeneration.Usage == nil || !result.ImageGeneration.Usage.Settled {
				t.Fatalf("runtime interrupted or did not settle: calls=%d usage=%+v", calls, result.ImageGeneration.Usage)
			}
			want := "9.700000"
			if mode == "per_token" {
				want = "9.999998"
			}
			if state := textWalletState(t, mux); state.Balance != want || state.Held != "0.000000" {
				t.Fatalf("wallet money mismatch: %+v", state)
			}
			records, e := ledger.Service().Records(testWorkflowContext(), 1)
			if e != nil || len(records) != 1 || records[0].Settlement.Status != "settled" || records[0].Settlement.Quote.Version.ID != plan.ID {
				t.Fatalf("frozen price/final settlement lost: %+v %v", records, e)
			}
		})
	}
}

func TestActualRuntimeDB1UsesPublishedPriceWithoutLegacyCharge(t *testing.T) {
	s, _, devices, _ := poolFixture(t, 1, 3)
	ledger, mux := realRuntimeFixture(t, s, "10")
	ref := "browser:pool:seedance-2.0-fast"
	publishRuntimePlan(t, ledger, publishedPlan(t, ref, "retail", "browser_pool", "per_request", "0.4"))
	s.assetSink = &poolAssets{image: videoReferenceImageFixture(t, "png")}
	_, id := browserWorkflow(t, s, testWorkflowContext(), "pool")
	_, worker := poolClaim(t, s, devices[0]["token"])
	for _, phase := range []string{"submitting", "accepted", "downloading"} {
		poolEvent(t, s, worker, devices[0]["token"], id, phase, "")
	}
	if e := s.CompleteBrowserVideo(worker, devices[0]["token"], id, append([]byte{0, 0, 0, 24}, []byte("ftypisom00000000")...)); e != nil {
		t.Fatal(e)
	}
	if state := textWalletState(t, mux); state.Balance != "9.600000" || len(state.Charges) != 0 {
		t.Fatal("new DB1 reused mutable legacy wallet billing", state)
	}
}
