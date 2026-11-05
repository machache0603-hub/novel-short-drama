package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
)

func routeUpstreamFixture(t *testing.T) (*service, modelRoute) {
	t.Helper()
	s := newTestService(t)
	s.routes = &routeRegistry{Path: filepath.Join(t.TempDir(), "routes.json")}
	group, err := s.routes.Save(context.Background(), modelRoute{
		Name: "视频主力", Kind: "video", Model: "seedance2.5 cheap", Enabled: true, Threshold: 5,
		Members: []routeMember{{Provider: "b", Priority: 20}, {Provider: "a", Priority: 10}},
	})
	if err != nil {
		t.Fatal(err)
	}
	s.videoModels = &videoModelRegistry{
		managedStore: &videoProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")},
		managed: []managedVideoProvider{
			{ID: "a", Name: "甲服务商", Protocol: "yihong-seedance", Base: "https://a.example.com", Key: "sk-private-a", PublicBase: "https://private-a.example.com",
				Models: []string{group.Model, "other-model"}, Enabled: true, Prices: map[string]modelPrice{group.Model: {Mode: "per_request", UnitPrice: "7"}},
				Catalog: []contract.CatalogVideoModel{{Model: group.Model, UnitPrice: "999"}}},
			{ID: "b", Name: "乙服务商", Protocol: "yihong-seedance", Base: "https://b.example.com", Key: "sk-private-b",
				Models: []string{group.Model}, Enabled: true, Prices: map[string]modelPrice{group.Model: {Mode: "per_request", UnitPrice: "8"}}},
		},
	}
	if err := s.videoModels.managedStore.Save(context.Background(), s.videoModels.managed); err != nil {
		t.Fatal(err)
	}
	return s, group
}

func routeUpstreamRequest(mux http.Handler, ctx context.Context, kind, model string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("GET", "/api/admin/model-routes/upstream?kind="+url.QueryEscape(kind)+"&model="+url.QueryEscape(model), nil).WithContext(ctx)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	return w
}

func routeUpstreamAdminContext() context.Context {
	return ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
}

func decodeRouteUpstream(t *testing.T, w *httptest.ResponseRecorder) routeUpstreamView {
	t.Helper()
	var envelope struct {
		Code int               `json:"code"`
		Data routeUpstreamView `json:"data"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &envelope) != nil || envelope.Code != 0 {
		t.Fatal("invalid route reference response", w.Code, w.Body.String())
	}
	return envelope.Data
}

func TestRouteUpstreamRequiresAdminAndExactConfiguredModel(t *testing.T) {
	s, group := routeUpstreamFixture(t)
	var calls atomic.Int32
	mux := http.NewServeMux()
	(&Module{svc: s}).registerRouteUpstreamUsing(mux, func(context.Context, pricingAccount) map[string]*upstreamPriceReference {
		calls.Add(1)
		return nil
	})
	for _, ctx := range []context.Context{
		context.Background(), ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"}),
	} {
		if w := routeUpstreamRequest(mux, ctx, group.Kind, group.Model); w.Code != 403 || calls.Load() != 0 {
			t.Fatal("unauthorized reference fetch", w.Code, calls.Load())
		}
	}
	for _, model := range []string{"Seedance2.5 cheap", "seedance2.5-cheap", " " + group.Model, group.Model + " ", "missing"} {
		if w := routeUpstreamRequest(mux, routeUpstreamAdminContext(), group.Kind, model); w.Code != 404 || calls.Load() != 0 {
			t.Fatal("non-exact model matched", model, w.Code)
		}
	}
	if w := routeUpstreamRequest(mux, routeUpstreamAdminContext(), "unknown", group.Model); w.Code != 400 {
		t.Fatal("unknown kind accepted", w.Code)
	}
	w := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/api/admin/model-routes/upstream?kind=video&model=first&model=second", nil).WithContext(routeUpstreamAdminContext())
	mux.ServeHTTP(w, r)
	if w.Code != 400 || calls.Load() != 0 {
		t.Fatal("ambiguous query accepted", w.Code)
	}
	view := decodeRouteUpstream(t, routeUpstreamRequest(mux, routeUpstreamAdminContext(), group.Kind, group.Model))
	if calls.Load() != 2 || len(view.Channels) != 2 {
		t.Fatal("exact model not queried", calls.Load(), view)
	}
}

func TestRouteUpstreamDistinctPricesAreFreshAndReadOnly(t *testing.T) {
	s, group := routeUpstreamFixture(t)
	beforeProviders, _ := json.Marshal(s.videoModels.managed)
	beforeRoutes := s.routes.List()
	beforeFile, err := os.ReadFile(s.videoModels.managedStore.Path)
	if err != nil {
		t.Fatal(err)
	}
	beforeRouteFile, err := os.ReadFile(s.routes.Path)
	if err != nil {
		t.Fatal(err)
	}
	var round atomic.Int32
	round.Store(1)
	mux := http.NewServeMux()
	(&Module{svc: s}).registerRouteUpstreamUsing(mux, func(ctx context.Context, p pricingAccount) map[string]*upstreamPriceReference {
		if !s.videoModels.mu.TryLock() {
			t.Error("registry locked during network fetch")
		} else {
			s.videoModels.mu.Unlock()
		}
		deadline, ok := ctx.Deadline()
		if !ok || time.Until(deadline) > 15*time.Second || !reflect.DeepEqual(p.Models, []string{group.Model}) {
			t.Error("missing deadline or exact model scope", p.Models)
		}
		// A fetcher receives an independent snapshot, even for nested pricing.
		p.Prices[group.Model] = modelPrice{Mode: "per_request", UnitPrice: "123"}
		if len(p.Catalog) != 0 {
			p.Catalog[0].UnitPrice = "123"
		}
		if round.Load() == 3 {
			return map[string]*upstreamPriceReference{group.Model: {Status: "unavailable", Note: p.Key + " " + p.Base, UnitPrice: "10000"}}
		}
		rate := fmt.Sprint(round.Load())
		if p.Base == "https://b.example.com" {
			rate += ".5"
		}
		ref := referencePrice(upstreamPriceReference{
			Currency: "CNY", UpstreamModel: group.Model, UpstreamName: "上游显示名称",
			SourceURL: "https://public.example.com/api/pricing", SourceLabel: "实时公开价格接口", UpdatedAt: time.Now().UTC().Format(time.RFC3339),
		}, modelPrice{Mode: "per_request", UnitPrice: rate})
		return map[string]*upstreamPriceReference{group.Model: ref, "other-model": referencePrice(upstreamPriceReference{Currency: "CNY"}, modelPrice{Mode: "per_request", UnitPrice: "99999"})}
	})
	for i := 1; i <= 3; i++ {
		round.Store(int32(i))
		w := routeUpstreamRequest(mux, routeUpstreamAdminContext(), group.Kind, group.Model)
		view := decodeRouteUpstream(t, w)
		if w.Header().Get("Cache-Control") != "no-store" || view.FetchedAt == "" || view.Model != group.Model || view.GroupName != group.Name || !view.GroupEnabled {
			t.Fatal("missing response metadata", w.Header(), view)
		}
		if len(view.Channels) != 2 || view.Channels[0].ProviderID != "a" || view.Channels[1].ProviderID != "b" {
			t.Fatal("priority order lost", view.Channels)
		}
		for j, channel := range view.Channels {
			if channel.ProviderName != []string{"甲服务商", "乙服务商"}[j] || channel.SitePrice.UnitPrice != []string{"7", "8"}[j] || !channel.Available || channel.UpstreamModel != group.Model {
				t.Fatal("provider metadata or local tariff incorrect", channel)
			}
			if i == 3 {
				assertUnavailableReference(t, channel.UpstreamReference)
			} else if channel.UpstreamReference.UnitPrice != []string{fmt.Sprint(i), fmt.Sprintf("%d.5", i)}[j] || channel.UpstreamReference.UpstreamName != "上游显示名称" {
				t.Fatal("price came from another provider, local or historical tariff", channel.UpstreamReference)
			}
		}
		for _, secret := range []string{"sk-private", "https://a.example.com", "https://b.example.com", "private-a.example.com", "99999", "other-model"} {
			if strings.Contains(w.Body.String(), secret) {
				t.Fatal("configuration or unrelated model leaked", secret, w.Body.String())
			}
		}
	}
	afterProviders, _ := json.Marshal(s.videoModels.managed)
	afterFile, _ := os.ReadFile(s.videoModels.managedStore.Path)
	afterRouteFile, _ := os.ReadFile(s.routes.Path)
	if string(beforeProviders) != string(afterProviders) || !reflect.DeepEqual(beforeRoutes, s.routes.List()) || string(beforeFile) != string(afterFile) || string(beforeRouteFile) != string(afterRouteFile) {
		t.Fatal("read-only fetch changed persisted configuration, prices or routing health")
	}
}

func TestRouteUpstreamIncludesDisabledBlockedAndMissingMembers(t *testing.T) {
	s, group := routeUpstreamFixture(t)
	s.videoModels.managed[0].Enabled = false
	s.routes.Groups[0].Members[0].Blocked = true // b
	s.routes.Groups[0].Members[0].LastError = "sk-private-upstream-error https://secret.example.com"
	s.routes.Groups[0].Members = append(s.routes.Groups[0].Members, routeMember{Provider: "deleted", Priority: 30})
	var calls atomic.Int32
	mux := http.NewServeMux()
	(&Module{svc: s}).registerRouteUpstreamUsing(mux, func(context.Context, pricingAccount) map[string]*upstreamPriceReference {
		calls.Add(1)
		return map[string]*upstreamPriceReference{group.Model: referencePrice(upstreamPriceReference{Currency: "CNY"}, modelPrice{Mode: "per_request", UnitPrice: "2"})}
	})
	view := decodeRouteUpstream(t, routeUpstreamRequest(mux, routeUpstreamAdminContext(), group.Kind, group.Model))
	if calls.Load() != 2 || len(view.Channels) != 3 {
		t.Fatal("disabled or blocked provider disappeared", calls.Load(), view)
	}
	for i, want := range []string{"服务商已停用", "渠道已熔断", "服务商不存在"} {
		channel := view.Channels[i]
		if channel.Available || channel.Status != want {
			t.Fatal("incorrect local availability", channel)
		}
		if i < 2 && channel.UpstreamReference.Status != "available" {
			t.Fatal("disabled channel did not receive current reference price")
		}
	}
	s.routes.Groups[0].Enabled = false
	view = decodeRouteUpstream(t, routeUpstreamRequest(mux, routeUpstreamAdminContext(), group.Kind, group.Model))
	if view.GroupEnabled || view.Channels[0].Status != "分组已停用" || view.Channels[1].Status != "分组已停用" {
		t.Fatal("disabled group was treated as routable", view)
	}
}

func TestRouteUpstreamConcurrencyBoundAndCancellation(t *testing.T) {
	s, group := routeUpstreamFixture(t)
	s.videoModels.managed = nil
	s.routes.Groups[0].Members = nil
	for i := 0; i < 9; i++ {
		id := fmt.Sprintf("p%d", i)
		s.videoModels.managed = append(s.videoModels.managed, managedVideoProvider{ID: id, Name: id, Base: "https://example.com", Key: "private", Models: []string{group.Model}, Enabled: true})
		s.routes.Groups[0].Members = append(s.routes.Groups[0].Members, routeMember{Provider: id, Priority: i + 1})
	}
	var active, maximum, calls atomic.Int32
	started := make(chan struct{}, 4)
	mux := http.NewServeMux()
	(&Module{svc: s}).registerRouteUpstreamUsing(mux, func(ctx context.Context, _ pricingAccount) map[string]*upstreamPriceReference {
		current := active.Add(1)
		defer active.Add(-1)
		calls.Add(1)
		for {
			old := maximum.Load()
			if current <= old || maximum.CompareAndSwap(old, current) {
				break
			}
		}
		started <- struct{}{}
		<-ctx.Done()
		return nil
	})
	ctx, cancel := context.WithCancel(routeUpstreamAdminContext())
	defer cancel()
	results := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() { results <- routeUpstreamRequest(mux, ctx, group.Kind, group.Model) }()
	}
	for range 4 {
		select {
		case <-started:
		case <-time.After(3 * time.Second):
			t.Fatal("four lookups did not run concurrently")
		}
	}
	if maximum.Load() != 4 || calls.Load() != 4 {
		t.Fatal("global four-request bound violated", maximum.Load(), calls.Load())
	}
	cancel()
	for range 2 {
		select {
		case w := <-results:
			view := decodeRouteUpstream(t, w)
			if len(view.Channels) != 9 {
				t.Fatal("cancelled lookup removed local members")
			}
			for _, channel := range view.Channels {
				assertUnavailableReference(t, channel.UpstreamReference)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("cancellation did not release fetch workers")
		}
	}
	if active.Load() != 0 || calls.Load() != 4 {
		t.Fatal("cancelled request fetched additional channels", calls.Load())
	}
}

func TestRouteUpstreamReferenceKeepsOnlySafeMetadata(t *testing.T) {
	ref := referencePrice(upstreamPriceReference{Currency: "CNY", UpstreamModel: "model", UpstreamName: "上游型号", SourceURL: "https://api.miaowuai.store/v1/dream/model_list?type=video"}, modelPrice{Mode: "per_request", UnitPrice: "1"})
	if got := routeUpstreamReference(ref, "sk-secret", "model"); got.SourceURL != ref.SourceURL || got.UpstreamName != "上游型号" {
		t.Fatal("safe public source metadata lost", got)
	}
	ref.SourceURL = "https://upstream.example.com/api/pricing?key=sk-secret"
	ref.Note = "sk-secret"
	got := routeUpstreamReference(ref, "sk-secret", "model")
	if got.Status != "available" || got.SourceURL != "" || strings.Contains(got.Note, "sk-secret") {
		t.Fatal("unsafe source leaked or invalidated valid quote", got)
	}
	if got := routeUpstreamReference(ref, "sk-secret", "different"); got.Status != "unavailable" {
		t.Fatal("upstream model mismatch accepted")
	}
	ref.Status, ref.UnitPrice, ref.Note = "unavailable", "99999", "sk-secret raw upstream error"
	got = routeUpstreamReference(ref, "sk-secret", "model")
	assertUnavailableReference(t, got)
	if got.UpstreamModel != "model" || got.UpstreamName != "上游型号" {
		t.Fatal("known model identity lost when price unavailable", got)
	}
	ref.Note = "无法获取上游价格：存在多个非 default 分组，无法确认当前分组。"
	if got := routeUpstreamReference(ref, "sk-secret", "model"); got.Note != ref.Note {
		t.Fatal("trusted unavailable reason was discarded", got.Note)
	}
}
