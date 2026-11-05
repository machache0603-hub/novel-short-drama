package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/internal/task/video/minimax_h3"
	"backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
)

func TestRetailPricingAllProviderProtocolsWithoutUpstream(t *testing.T) {
	for _, tc := range []struct {
		kind, protocol string
		price          modelPrice
	}{
		{"text", "text", modelPrice{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}},
		{"image", imagegen.ProtocolTasks, modelPrice{Mode: "per_request", UnitPrice: "0.123456"}},
		{"image", imagegen.ProtocolXuetian, modelPrice{Mode: "per_request", UnitPrice: "0.2"}},
		{"video", seedance.Protocol, modelPrice{Mode: "per_second", UnitPrice: "0.3"}},
		{"video", videotasks.Protocol, modelPrice{Mode: "per_second", UnitPrice: "0.4"}},
		{"video", yihong.Protocol, modelPrice{Mode: "per_second", UnitPrice: "0.5"}},
		{"video", miaowu.Protocol, modelPrice{Mode: "per_request", UnitPrice: "0.6"}},
		{"video", minimaxh3.Protocol, modelPrice{Mode: "per_request", UnitPrice: "0.7"}},
	} {
		t.Run(tc.protocol, func(t *testing.T) {
			s := newTestService(t)
			const model = "configured-model"
			base := "https://pricing-unavailable.invalid"
			switch tc.kind {
			case "text":
				s.textProviders = &textProviderRegistry{managed: []managedTextProvider{{ID: "p", Base: base, Models: []string{model}}}, managedStore: &textProviderStore{Path: filepath.Join(t.TempDir(), "text.json")}}
			case "image":
				s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Protocol: tc.protocol, Base: base, Models: []string{model}}}, managedStore: &imageProviderStore{Path: filepath.Join(t.TempDir(), "image.json")}}
			case "video":
				s.videoModels = &videoModelRegistry{managed: []managedVideoProvider{{ID: "p", Protocol: tc.protocol, Base: base, Models: []string{model}, SyncedAt: "2026-10-22T00:00:00Z"}}, managedStore: &videoProviderStore{Path: filepath.Join(t.TempDir(), "video.json")}}
			}
			before, _ := s.pricingAccount(tc.kind, "p")
			mux := http.NewServeMux()
			(&Module{svc: s}).registerModelPricing(mux)
			call := func(method string, body any) *httptest.ResponseRecorder {
				encoded, _ := json.Marshal(body)
				r := httptest.NewRequest(method, "/api/admin/model-prices/"+tc.kind+"/p", strings.NewReader(string(encoded)))
				r = r.WithContext(ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: 1, Role: "admin"}))
				w := httptest.NewRecorder()
				mux.ServeHTTP(w, r)
				return w
			}
			get := call("GET", nil)
			var result struct {
				Data struct{ Models []modelPricingRow }
			}
			if get.Code != 200 || json.Unmarshal(get.Body.Bytes(), &result) != nil || len(result.Data.Models) != 1 || len(result.Data.Models[0].BillingModes) == 0 {
				t.Fatal("unavailable upstream disabled local pricing", get.Body.String())
			}
			assertUnavailableReference(t, result.Data.Models[0].UpstreamReference)
			getAccount, _ := s.pricingAccount(tc.kind, "p")
			if before.revision() != getAccount.revision() {
				t.Fatal("GET invented a stored tariff")
			}
			put := call("PUT", map[string]any{"revision": before.revision(), "prices": map[string]modelPrice{model: tc.price}})
			if put.Code != 200 {
				t.Fatal("cannot save independent retail price", put.Code, put.Body.String())
			}
			after, _ := s.pricingAccount(tc.kind, "p")
			if !reflect.DeepEqual(after.Prices[model], tc.price) || after.Base != before.Base || before.revision() == after.revision() {
				t.Fatal("price was not persisted independently")
			}
			if row := accountPricingRows(context.Background(), after)[0]; row.Mode != tc.price.Mode {
				t.Fatal("saved retail unit replaced by upstream/default unit", row)
			}
		})
	}
}

func TestMiaowuRetailUnitIndependentFromProcurementAndSync(t *testing.T) {
	s, group := miaowuRuntimeFixture(t)
	p := &s.videoModels.managed[0]
	p.Prices[group.Model] = modelPrice{Mode: "per_request", ResolutionPrices: map[string]string{"480p": "2", "720p": "3"}}
	if err := miaowuRuntimeError(*p, group.Model); err != nil {
		t.Fatal("retail unit is still coupled to procurement", err)
	}
	var receipt meter.Usage
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipt = u; return nil })
	if err := s.executeRoute(ctx, "video", group.Model, func(ctx context.Context, _ routeTarget) error {
		return meter.Observe(ctx, meter.Usage{TaskID: "local-test", Status: "succeeded", DurationSec: 15, Resolution: "720p"})
	}); err != nil || !receipt.Settled || receipt.ActualCost != "3" {
		t.Fatal("retail unit did not control actual settlement", err, receipt)
	}
	s.videoModels.managedStore = &videoProviderStore{Path: filepath.Join(t.TempDir(), "video.json")}
	syncFixtureMiaowuCatalog(t, s.videoModels, p.ID, []string{group.Model})
	if err := miaowuRuntimeError(s.videoModels.managed[0], group.Model); err != nil || s.videoModels.managed[0].Prices[group.Model].Mode != "per_request" {
		t.Fatal("catalog sync invalidated or replaced a manual retail unit", err)
	}
	p = &s.videoModels.managed[0]
	p.Catalog = nil
	if err := miaowuRuntimeError(*p, group.Model); err == nil {
		t.Fatal("a saved price reenabled a removed model")
	}
}

type retailVideoFixture struct{}

func (retailVideoFixture) Name() string { return "local pricing fixture" }
func (retailVideoFixture) GenerateVideo(context.Context, videoRequest) (mediaOutput, int, error) {
	return mediaOutput{Data: []byte("test"), Mime: "video/mp4"}, 0, nil
}
func (retailVideoFixture) Modes() ([]contract.VideoModeDTO, string) {
	return []contract.VideoModeDTO{{ID: "text", DurationDefault: 8, Resolutions: []string{"720p"}}}, "text"
}

func TestVideoRetailPriceReceivesRequestCoordinatesAndSingleSuccess(t *testing.T) {
	price := modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"720p": "0.25"}}
	var receipts []meter.Usage
	parent := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipts = append(receipts, price.Receipt(u)); return nil })
	ctx, finish := videoPricingContext(parent, retailVideoFixture{}, videoParams{})
	if err := meter.Report(ctx, "native-task", "succeeded", meter.Billing{}, meter.TokenUsage{}); err != nil {
		t.Fatal(err)
	}
	if err := finish(); err != nil || len(receipts) != 1 || !receipts[0].Settled || receipts[0].ActualCost != "2.000000" || receipts[0].DurationSec != 8 {
		t.Fatal("missing dimensions or duplicate success", err, receipts)
	}
	// A legacy driver has no receipt; finalize its tariff only after it returns
	// a successful result. Repeated finalization must not create a second debit.
	receipts = nil
	_, finish = videoPricingContext(parent, retailVideoFixture{}, videoParams{DurationSec: 12, Resolution: "720p"})
	if err := finish(); err != nil {
		t.Fatal(err)
	}
	if err := finish(); err != nil || len(receipts) != 1 || receipts[0].ActualCost != "3.000000" || receipts[0].InputTokens != nil || receipts[0].OutputTokens != nil {
		t.Fatal("legacy success was not priced exactly once", err, receipts)
	}
}
