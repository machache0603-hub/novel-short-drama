package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestUpstreamReferencesNeverUseHistoricalOrSavedPrices(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	for _, p := range []pricingAccount{
		{Base: "https://api.miaowuai.store", Protocol: miaowu.Protocol, Key: "sk-private", Models: []string{"seedance-2.0-mini"}, SyncedAt: "2026-10-14T01:00:00Z", Catalog: []contract.CatalogVideoModel{{Model: "seedance-2.0-mini", PricingMode: "per_request", UnitPrice: "8"}}},
		{Base: "https://api.miaowuai.store", Protocol: miaowu.Protocol, Key: "sk-private", Models: []string{"dola-seedance-2.5"}},
		{Base: "https://yihongapi.com", Protocol: yihong.Protocol, Models: []string{"seedance2.5 super", "seedance-2.0-mini-deal"}},
		{Base: "https://yihongapi.com", Protocol: "text", Models: []string{"gpt-6-astra"}},
		{Base: "https://api.deepseek.com/v1", Protocol: "text", Models: []string{"deepseek-flash", "deepseek-v4-pro", "deepseek-chat"}},
	} {
		p.Prices = map[string]modelPrice{p.Models[0]: {Mode: "per_request", UnitPrice: "99"}}
		revision := p.revision()
		for _, row := range accountPricingRows(ctx, p) {
			assertUnavailableReference(t, row.UpstreamReference)
		}
		for _, ref := range liveAccountPricingReferences(ctx, p) {
			assertUnavailableReference(t, ref)
		}
		if p.revision() != revision {
			t.Fatal("reference lookup changed site tariff or saved catalog")
		}
	}
}

func assertUnavailableReference(t *testing.T, ref *upstreamPriceReference) {
	t.Helper()
	if ref == nil || ref.Status != "unavailable" || ref.UnitPrice != "" || ref.InputPrice != "" || ref.OutputPrice != "" || len(ref.ResolutionPrices) != 0 || !strings.Contains(ref.Note, "无法获取上游价格") {
		t.Fatalf("failed lookup published a stale or invented price: %+v", ref)
	}
}

func TestLivePublicReferenceNeverLeaksKeyOrInfersUnspecifiedUnits(t *testing.T) {
	for _, body := range []string{
		`{"success":true,"data":[{"model_name":"model","quota_type":1,"model_price":0.03}]}`,
		`{"success":true,"data":[{"model_name":"model","quota_type":0,"model_ratio":2,"completion_ratio":3}]}`,
		`{"success":false,"message":"sk-private-secret"}`,
		`<html>no pricing API</html>`,
		strings.Repeat("x", (2<<20)+1),
	} {
		client := &http.Client{Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
			if r.Method != http.MethodGet || (r.URL.Path != "/api/pricing" && r.URL.Path != "/api/status") || r.Header.Get("Authorization") != "" || r.URL.RawQuery != "" {
				t.Fatal("unexpected credential, query or mutation", r.URL)
			}
			if r.URL.Path == "/api/status" {
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"success":true,"data":{"quota_per_unit":500000}}`))}, nil
			}
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
		})}
		refs := livePublicPricingReferences(context.Background(), client, pricingAccount{Base: "https://example.com/v1", Key: "sk-private-secret", Models: []string{"model"}}, map[string]*upstreamPriceReference{"model": unavailableReference("unknown", "")})
		assertUnavailableReference(t, refs["model"])
		encoded, _ := json.Marshal(refs)
		if strings.Contains(string(encoded), "sk-private-secret") {
			t.Fatal("upstream response or credential leaked")
		}
	}
	for _, base := range []string{"https://user:secret@example.com", "https://127.0.0.1", "https://example.com/v1?key=secret", "http://example.com"} {
		client := &http.Client{Transport: discoveryTransport(func(*http.Request) (*http.Response, error) {
			t.Fatal("unsafe upstream URL requested")
			return nil, nil
		})}
		refs := livePublicPricingReferences(context.Background(), client, pricingAccount{Base: base}, map[string]*upstreamPriceReference{"model": unavailableReference("unknown", "")})
		assertUnavailableReference(t, refs["model"])
	}
}

func TestReferencePriceRejectsUnknownCurrencyAndPreservesFreePrices(t *testing.T) {
	if ref := referencePrice(upstreamPriceReference{Currency: "CNY"}, modelPrice{Mode: "per_request", UnitPrice: "0"}); ref.Status != "available" || ref.UnitPrice != "0" {
		t.Fatal("explicit free price lost", ref)
	}
	assertUnavailableReference(t, referencePrice(upstreamPriceReference{}, modelPrice{Mode: "per_request", UnitPrice: "2"}))
	assertUnavailableReference(t, referencePrice(upstreamPriceReference{Currency: "CNY"}, modelPrice{Mode: "usage_ratio", UnitPrice: "2"}))
	prices := map[string]string{"480p": "0", "720p": "0.2"}
	ref := referencePrice(upstreamPriceReference{Currency: "CNY"}, modelPrice{Mode: "per_second", UnitPrice: "0", ResolutionPrices: prices})
	if ref.UnitPrice != "" || ref.ResolutionPrices["720p"] != "0.2" {
		t.Fatal("resolution reference has an ambiguous fallback")
	}
	ref.ResolutionPrices["720p"] = "999"
	if prices["720p"] != "0.2" {
		t.Fatal("reference aliases source data")
	}
}

func TestAdminLiveReferencesAreFreshIndependentAndAdminOnly(t *testing.T) {
	s := newTestService(t)
	provider := managedVideoProvider{ID: "vp-ref", Name: "参考价格测试", Base: "https://api.miaowuai.store", Key: "sk-private-reference", Protocol: miaowu.Protocol, Models: []string{"seedance-model"}, SyncedAt: "2026-10-14T01:00:00Z",
		Prices: map[string]modelPrice{"seedance-model": {Mode: "per_request", UnitPrice: "2"}}, Catalog: []contract.CatalogVideoModel{{Model: "seedance-model", PricingMode: "per_request", UnitPrice: "0.5"}},
	}
	s.videoModels = &videoModelRegistry{managed: []managedVideoProvider{provider}, managedStore: &videoProviderStore{Path: filepath.Join(t.TempDir(), "video-providers.json")}}
	mux := http.NewServeMux()
	calls := 0
	(&Module{svc: s}).registerModelPricingUsing(mux, func(ctx context.Context, account pricingAccount) map[string]*upstreamPriceReference {
		calls++
		deadline, exists := ctx.Deadline()
		if !exists || time.Until(deadline) > 15*time.Second || account.Key != provider.Key {
			t.Fatal("missing deadline or provider context")
		}
		if calls >= 3 {
			return map[string]*upstreamPriceReference{"seedance-model": unavailableReference("per_request", "：本次上游查询失败。")}
		}
		return map[string]*upstreamPriceReference{"seedance-model": referencePrice(upstreamPriceReference{Currency: "CNY", UpdatedAt: time.Now().UTC().Format(time.RFC3339)}, modelPrice{Mode: "per_request", UnitPrice: fmt.Sprint(calls)})}
	})
	adminCtx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
	call := func(method, suffix, body string, admin bool) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(method, "/api/admin/model-prices/video/vp-ref"+suffix, strings.NewReader(body))
		if admin {
			r = r.WithContext(adminCtx)
		}
		mux.ServeHTTP(w, r)
		return w
	}
	if w := call("GET", "/references", "", false); w.Code != http.StatusForbidden || calls != 0 {
		t.Fatal("non-admin fetched private provider references")
	}
	before, _ := s.pricingAccount("video", provider.ID)
	w := call("GET", "", "", true)
	if w.Code != http.StatusOK || calls != 0 || strings.Contains(w.Body.String(), `"status":"available"`) {
		t.Fatal("site settings GET fetched or published reference price", w.Body.String())
	}
	for i := 1; i <= 3; i++ {
		w = call("GET", "/references", "", true)
		if w.Code != http.StatusOK || calls != i || w.Header().Get("Cache-Control") != "no-store" || strings.Contains(w.Body.String(), provider.Key) {
			t.Fatal("reference GET cached, unprotected or exposed key", w.Body.String())
		}
		var response struct {
			Data struct {
				References map[string]*upstreamPriceReference `json:"references"`
				FetchedAt  string                             `json:"fetchedAt"`
			} `json:"data"`
		}
		if json.Unmarshal(w.Body.Bytes(), &response) != nil || response.Data.FetchedAt == "" {
			t.Fatal("invalid reference envelope")
		}
		ref := response.Data.References["seedance-model"]
		if i < 3 && ref.UnitPrice != fmt.Sprint(i) {
			t.Fatal("did not fetch the latest reference", ref)
		}
		if i == 3 {
			assertUnavailableReference(t, ref)
		}
	}
	after, _ := s.pricingAccount("video", provider.ID)
	if before.revision() != after.revision() || !reflect.DeepEqual(before, after) {
		t.Fatal("reference refresh changed site revision, prices or catalog")
	}
	body, _ := json.Marshal(map[string]any{"revision": before.revision(), "prices": map[string]modelPrice{"seedance-model": {Mode: "per_request", UnitPrice: "3"}}, "upstreamReference": map[string]any{"unitPrice": "999"}})
	w = call("PUT", "", string(body), true)
	if w.Code != http.StatusOK || calls != 3 {
		t.Fatal("site save called offline reference provider", w.Code, w.Body.String())
	}
	stored, err := s.videoModels.managedStore.Load(context.Background())
	if err != nil || len(stored) != 1 || stored[0].Prices["seedance-model"].UnitPrice != "3" || !reflect.DeepEqual(stored[0].Catalog, provider.Catalog) || stored[0].Key != provider.Key {
		t.Fatal("PUT changed upstream data or lost site price", err)
	}
	if w := call("PUT", "", string(body), true); w.Code == http.StatusOK {
		t.Fatal("price revision guard bypassed")
	}
}

func TestGenericSavedTariffCanBeChangedWhenUpstreamUnavailable(t *testing.T) {
	s, _ := routeFixture(t)
	s.imageModels.managedStore = &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}
	s.imageModels.managed[0].Base = "https://127.0.0.1"
	s.imageModels.managed[0].Models = []string{"existing", "unpriced"}
	s.imageModels.managed[0].Prices = map[string]modelPrice{"existing": {Mode: "per_request", UnitPrice: "1"}}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerModelPricing(mux)
	account, _ := s.pricingAccount("image", "a")
	body, _ := json.Marshal(map[string]any{"revision": account.revision(), "prices": map[string]modelPrice{"existing": {Mode: "per_request", UnitPrice: "4"}}})
	w := httptest.NewRecorder()
	r := httptest.NewRequest("PUT", "/api/admin/model-prices/image/a", strings.NewReader(string(body))).WithContext(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"}))
	mux.ServeHTTP(w, r)
	if w.Code != http.StatusOK || s.imageModels.managed[0].Prices["existing"].UnitPrice != "4" {
		t.Fatal("upstream unavailability blocked existing tariff update", w.Code, w.Body.String())
	}
	if _, exists := s.imageModels.managed[0].Prices["unpriced"]; exists {
		t.Fatal("unrelated unpriced model was changed")
	}
}
