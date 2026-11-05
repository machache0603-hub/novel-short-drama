package app

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
)

func TestMiaowuManagedCatalogPricingAndSignedReferences(t *testing.T) {
	ctx := testWorkflowContext()
	s := newTestService(t)
	r := &videoModelRegistry{managedStore: &videoProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}}
	s.videoModels = r
	p := managedVideoProvider{Name: "喵呜", Protocol: miaowu.Protocol, Base: "https://api.miaowuai.store/v1", Key: "miaowu-private-key", PublicBase: "https://app.example.com", Models: miaowu.Models()}
	v, err := r.saveManaged(ctx, "", p)
	if err != nil {
		t.Fatal(err)
	}
	syncFixtureMiaowuCatalog(t, r, v.ID, p.Models)
	if err = r.enableManaged(ctx, v.ID, true); err != nil {
		t.Fatal(err)
	}
	list := r.List()
	if len(list) != 9 {
		t.Fatal(list)
	}
	for _, m := range list {
		if !m.Ready || m.ReferenceReady == nil || !*m.ReferenceReady || len(m.Modes) != 2 {
			t.Fatal(m)
		}
	}
	raw, _ := json.Marshal(r.adminList())
	if strings.Contains(string(raw), p.Key) {
		t.Fatal("密钥泄露")
	}
	account, _ := s.pricingAccount("video", v.ID)
	rows := accountPricingRows(ctx, account)
	if len(rows) != 9 || rows[0].Mode != "per_request" || rows[5].Price.ResolutionPrices["720p"] != "0.2" || len(rows[5].Resolutions) != 2 {
		t.Fatal(rows)
	}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerModelPricing(mux)
	call := func(prices map[string]modelPrice, admin bool) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]any{"revision": account.revision(), "prices": prices})
		c := ctx
		if admin {
			c = ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 1, Role: "admin"})
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("PUT", "/api/admin/model-prices/video/"+v.ID, strings.NewReader(string(body))).WithContext(c))
		return w
	}
	prices := map[string]modelPrice{"seedance-2.0-mini": {Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.12", "720p": "0.25"}}}
	if w := call(prices, false); w.Code != 403 {
		t.Fatal(w.Code)
	}
	for _, bad := range []modelPrice{{Mode: "per_request", UnitPrice: "1"}, {Mode: "per_second", UnitPrice: "1"}, {Mode: "per_second", ResolutionPrices: map[string]string{"480p": "1", "1080p": "2"}}, {Mode: "per_second", ResolutionPrices: map[string]string{"480p": "-1", "720p": "2"}}} {
		if w := call(map[string]modelPrice{"seedance-2.0-mini": bad}, true); w.Code == 200 {
			t.Fatal("错误定价未拦截")
		}
	}
	if w := call(prices, true); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := call(prices, true); w.Code == 200 {
		t.Fatal("过期价格覆盖")
	}
	p.Key = ""
	if _, err = r.saveManaged(ctx, v.ID, p); err != nil {
		t.Fatal(err)
	}
	stored, err := r.managedStore.Load(ctx)
	if err != nil || stored[0].Key != "miaowu-private-key" || stored[0].Prices["seedance-2.0-mini"].ResolutionPrices["480p"] != "0.12" {
		t.Fatal("自定义价格或密钥丢失", err)
	}
	user, _ := ctxutil.CurrentUser(ctx)
	s.assets = &referenceAssetReader{owner: user.ID, deny: "foreign"}
	s.videoLinks = newVideoAssetLinks(s.assets)
	n := NodeDTO{ID: "v", Role: roleVideo, Model: list[1].Ref, Video: &VideoParamsDTO{Mode: "omni"}, Attachments: []AttachmentDTO{{AssetID: "owned", Kind: "img"}}}
	req := taskRequest(n, "run")
	if err = s.prepareVideoReferences(ctx, n, nil, nil, &req); err != nil {
		t.Fatal(err)
	}
	if len(req.Images) != 1 || len(req.Images[0].Data) != 0 {
		t.Fatal("素材未转成签名链接")
	}
	u, _ := url.Parse(req.Images[0].URL)
	payload, _, _ := strings.Cut(u.Query().Get("token"), ".")
	decoded, _ := base64.RawURLEncoding.DecodeString(payload)
	var grant mediaGrant
	_ = json.Unmarshal(decoded, &grant)
	if grant.User != user.ID || grant.Asset != "owned" || time.Until(time.Unix(grant.Expires, 0)) < 119*time.Minute {
		t.Fatal(grant)
	}
	w := httptest.NewRecorder()
	s.videoLinks.serve(w, httptest.NewRequest("GET", req.Images[0].URL, nil))
	if w.Code != 200 {
		t.Fatal("合法素材无法读取", w.Code)
	}
	n.Attachments[0].AssetID = "foreign"
	req = taskRequest(n, "run")
	if s.prepareVideoReferences(ctx, n, nil, nil, &req) == nil {
		t.Fatal("越权素材未拦截")
	}
	if _, err = s.videoLinks.linkFor(ctx, p.PublicBase, "owned", 3*time.Hour); err == nil {
		t.Fatal("签名期限超限")
	}
}

func TestMiaowuPrimaryRouteCapabilitiesAndSettlement(t *testing.T) {
	s := newTestService(t)
	model := "seedance-2.0-mini"
	s.videoModels.managed = []managedVideoProvider{
		{ID: "old", Protocol: seedance.Protocol, Base: "https://example.com", Key: "old-key", Models: []string{model}, Enabled: true},
		{ID: "m", Protocol: miaowu.Protocol, Base: "https://api.miaowuai.store", Key: "new-key", Models: []string{model}, Enabled: true, SyncedAt: "2026-10-14T00:00:00Z", Catalog: fixtureMiaowuCatalog([]string{model}), Prices: map[string]modelPrice{model: miaowuDocumentPrice(model)}},
	}
	s.routes = &routeRegistry{Groups: []modelRoute{{Kind: "video", Model: model, Enabled: true, Members: []routeMember{{Provider: "old", Priority: 2}, {Provider: "m", Priority: 1}}}}}
	s.videoModels.routes = s.routes
	list := s.videoModels.List()
	if len(list) != 1 || list[0].Protocol != miaowu.Protocol || list[0].Modes[0].DurationMax != 15 || !s.videoModels.isMiaowu(list[0].Ref) {
		t.Fatal(list)
	}
	var receipt meter.Usage
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipt = u; return nil })
	err := s.executeRoute(ctx, "video", model, func(c context.Context, p routeTarget) error {
		if p.ID != "m" {
			t.Fatal("未按优先级调用")
		}
		return meter.Observe(c, meter.Usage{TaskID: "upstream", Status: "succeeded", DurationSec: 15, Resolution: "480p"})
	})
	if err != nil || receipt.ActualCost != "1.350000" || !receipt.Settled || receipt.Resolution != "480p" {
		t.Fatal(receipt, err)
	}
	price := modelDisplayPrice([]*modelPrice{priceForModel(s.videoModels.managed[1].Prices, model)})
	if price == nil || price.Min != "0.09" || price.Max != "0.2" || price.Mode != "per_second" {
		t.Fatal(price)
	}
}

func TestMiaowuProtocolChangeRequiresOwnKeyAndPrice(t *testing.T) {
	ctx := context.Background()
	r := &videoModelRegistry{managedStore: &videoProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}}
	p := managedVideoProvider{Name: "旧渠道", Protocol: seedance.Protocol, Base: "https://example.com", Key: "old-private", Models: []string{"seedance-2.0-mini"}}
	v, err := r.saveManaged(ctx, "", p)
	if err != nil {
		t.Fatal(err)
	}
	r.managed[0].Prices = map[string]modelPrice{"seedance-2.0-mini": {Mode: "per_request", UnitPrice: "9"}}
	p.Protocol, p.Base, p.Key = miaowu.Protocol, "https://api.miaowuai.store", ""
	if _, err = r.saveManaged(ctx, v.ID, p); err == nil {
		t.Fatal("旧渠道密钥被复用")
	}
	p.Key = "new-private"
	if _, err = r.saveManaged(ctx, v.ID, p); err != nil {
		t.Fatal(err)
	}
	syncFixtureMiaowuCatalog(t, r, v.ID, p.Models)
	if r.managed[0].Prices["seedance-2.0-mini"].Mode != "per_second" {
		t.Fatal("沿用旧渠道计费单位")
	}
}

func TestMiaowuQueuedReferencesRenewAfterAcquiringSlot(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx := testWorkflowContext()
		user, _ := ctxutil.CurrentUser(ctx)
		reader := &referenceAssetReader{owner: user.ID}
		s := &service{assets: reader, videoLinks: newVideoAssetLinks(reader)}
		old, err := s.videoLinks.linkFor(ctx, "https://app.example.com", "owned", 2*time.Hour)
		if err != nil {
			t.Fatal(err)
		}
		req := videoRequest{Images: []contract.MediaInputDTO{{AssetID: "owned", URL: old}}}
		// 虚拟时钟模拟长队列，不让测试实际等待。
		time.Sleep(3 * time.Hour)
		out, err := s.refreshMiaowuReferences(ctx, "https://app.example.com", req)
		if err != nil || out.Images[0].URL == old || req.Images[0].URL != old {
			t.Fatal("链接未刷新或改写了其他尝试", err)
		}
		w := httptest.NewRecorder()
		s.videoLinks.serve(w, httptest.NewRequest("GET", out.Images[0].URL, nil))
		if w.Code != 200 {
			t.Fatal("刷新后的素材链接不可用", w.Code)
		}
		w = httptest.NewRecorder()
		s.videoLinks.serve(w, httptest.NewRequest("GET", old, nil))
		if w.Code != 404 {
			t.Fatal("过期素材链接仍可用", w.Code)
		}
		reader.deny = "owned"
		if _, err = s.refreshMiaowuReferences(ctx, "https://app.example.com", req); err == nil {
			t.Fatal("排队后丧失权限的素材仍被提交")
		}
	})
}
