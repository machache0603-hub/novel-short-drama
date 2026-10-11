package app

import (
	"backend/internal/pkg/meter"
	"backend/internal/pkg/providerfail"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"testing"
)

func routeFixture(t *testing.T) (*service, modelRoute) {
	t.Helper()
	r := &routeRegistry{Path: filepath.Join(t.TempDir(), "routes.json")}
	g, e := r.Save(context.Background(), modelRoute{Name: "图片主力", Kind: "image", Model: "gpt-image-2", Enabled: true, Threshold: 5, Members: []routeMember{{Provider: "a", Priority: 10}, {Provider: "b", Priority: 20}}})
	if e != nil {
		t.Fatal(e)
	}
	s := newTestService(t)
	s.routes = r
	s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "a", Name: "A", Base: "https://a.example.com", Key: "secret-a", Models: imageModelNames, Enabled: true}, {ID: "b", Name: "B", Base: "https://b.example.com", Key: "secret-b", Models: imageModelNames, Enabled: true}}}
	return s, g
}
func TestRouteFailoverPersistentBlockAndManualRecovery(t *testing.T) {
	s, g := routeFixture(t)
	ctx := context.Background()
	for i := 0; i < 5; i++ {
		calls := []string{}
		err := s.executeRoute(ctx, "image", g.Model, func(c context.Context, p routeTarget) error {
			calls = append(calls, p.ID)
			if p.ID == "a" {
				return providerfail.HTTP(401, true)
			}
			return nil
		})
		if err != nil || !reflect.DeepEqual(calls, []string{"a", "b"}) {
			t.Fatalf("%v %v", calls, err)
		}
	}
	fresh := &routeRegistry{Path: s.routes.Path}
	if e := fresh.Load(ctx); e != nil {
		t.Fatal(e)
	}
	s.routes = fresh
	state, _ := fresh.Find("image", g.Model)
	if !state.Members[0].Blocked || state.Members[0].Failures != 5 {
		t.Fatal(state)
	}
	calls := []string{}
	if e := s.executeRoute(ctx, "image", g.Model, func(c context.Context, p routeTarget) error { calls = append(calls, p.ID); return nil }); e != nil {
		t.Fatal(e)
	}
	if !reflect.DeepEqual(calls, []string{"b"}) {
		t.Fatal(calls)
	}
	if e := fresh.Recover(ctx, g.ID, "a", 1, state.Revision); e != nil {
		t.Fatal(e)
	}
	_, ps := s.routeCandidates("image", g.Model)
	if ps[0].ID != "a" {
		t.Fatal(ps)
	}
	// Late results from before manual recovery cannot immediately block it again.
	if e := fresh.Record(ctx, g, "a", true, false, "late failure"); e != nil {
		t.Fatal(e)
	}
	state, _ = fresh.Find("image", g.Model)
	if state.Members[0].Failures != 0 {
		t.Fatal(state)
	}
}
func TestRouteBillingAndFailureBoundaries(t *testing.T) {
	for _, tc := range []struct {
		name     string
		err      error
		accepted bool
		calls    int
		faults   int
	}{{"parameter", providerfail.HTTP(400, true), false, 1, 0}, {"ambiguous", providerfail.HTTP(503, true), false, 1, 1}, {"accepted", providerfail.HTTP(401, true), true, 1, 1}, {"reject", providerfail.HTTP(401, true), false, 2, 1}} {
		t.Run(tc.name, func(t *testing.T) {
			s, g := routeFixture(t)
			calls := 0
			settles := 0
			ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error {
				if u.Settled {
					settles++
				}
				return nil
			})
			e := s.executeRoute(ctx, "image", g.Model, func(c context.Context, p routeTarget) error {
				calls++
				if calls == 1 {
					if tc.accepted {
						_ = meter.Report(c, "task-1", "running", meter.Billing{}, meter.TokenUsage{})
					} else if tc.name == "reject" {
						_ = meter.Report(c, "", "failed", meter.Billing{Status: "not_billed"}, meter.TokenUsage{})
					}
					return tc.err
				}
				return meter.Report(c, "task-2", "succeeded", meter.Billing{Status: "settled", Actual: json.Number("1.2")}, meter.TokenUsage{})
			})
			if calls != tc.calls {
				t.Fatal(calls, e)
			}
			state, _ := s.routes.Find("image", g.Model)
			if state.Members[0].Failures != tc.faults {
				t.Fatal(state)
			}
			if tc.name == "reject" && (e != nil || settles != 1) {
				t.Fatal(e, settles)
			}
		})
	}
}
func TestRouteSuccessResetAndConfigurationValidation(t *testing.T) {
	s, g := routeFixture(t)
	ctx := context.Background()
	_ = s.routes.Record(ctx, g, "a", true, false, "failure")
	_ = s.routes.Record(ctx, g, "a", false, true, "")
	state, _ := s.routes.Find("image", g.Model)
	if state.Members[0].Failures != 0 {
		t.Fatal(state)
	}
	g.Threshold = 0
	if e := s.validateRoute(&g); e != nil || g.Threshold != 5 {
		t.Fatal(e)
	}
	g.Members = append(g.Members, g.Members[0])
	if s.validateRoute(&g) == nil {
		t.Fatal("duplicate accepted")
	}
	if _, e := s.routes.Save(ctx, modelRoute{Kind: g.Kind, Model: g.Model}); e == nil {
		t.Fatal("duplicate model accepted")
	}
}
func TestRouteAdminAuthorization(t *testing.T) {
	s, _ := routeFixture(t)
	mux := http.NewServeMux()
	(&Module{svc: s}).registerRouteAdmin(mux)
	for _, method := range []string{"GET", "POST"} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, "/api/admin/model-routes", nil))
		if w.Code != 403 {
			t.Fatal(w.Code)
		}
	}
}
func TestRouteStopsWhenHealthPersistenceFails(t *testing.T) {
	s, g := routeFixture(t)
	s.routes.Path = filepath.Join(t.TempDir(), "missing", "routes.json")
	calls := 0
	e := s.executeRoute(context.Background(), "image", g.Model, func(c context.Context, p routeTarget) error { calls++; return providerfail.HTTP(401, true) })
	if e == nil || calls != 1 {
		t.Fatal(e, calls)
	}
}
func TestRouteAllRejectionsSettleOnce(t *testing.T) {
	s, g := routeFixture(t)
	settles := 0
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error {
		if u.Settled {
			settles++
		}
		return nil
	})
	err := s.executeRoute(ctx, "image", g.Model, func(c context.Context, p routeTarget) error {
		_ = meter.Report(c, "", "failed", meter.Billing{Status: "not_billed"}, meter.TokenUsage{})
		return providerfail.HTTP(401, true)
	})
	if err == nil || settles != 1 {
		t.Fatal(err, settles)
	}
	if fault, retry := providerfail.Classify(errors.New("invalid prompt")); fault || retry {
		t.Fatal("parameter considered fault")
	}
}
func TestVideoRouteCatalogAndLegacyReference(t *testing.T) {
	s, g := routeFixture(t)
	g.ID = ""
	g.Kind = "video"
	g.Model = "seedance-2.0"
	g.Members = []routeMember{{Provider: "v", Priority: 1}}
	_, e := s.routes.Save(context.Background(), g)
	if e != nil {
		t.Fatal(e)
	}
	s.videoModels.routes = s.routes
	s.videoModels.managed = []managedVideoProvider{{ID: "v", Base: "https://video.example.com", PublicBase: "https://app.example.com", Key: "secret", Models: []string{g.Model}, Enabled: true}}
	list := s.videoModels.List()
	var found bool
	for _, m := range list {
		if m.Ref == "route-video:"+g.Model {
			found = true
			if !m.Ready || m.ConfigError != "" || len(m.Modes) == 0 {
				t.Fatal(m)
			}
		}
		if m.Ref == "managed:v:"+g.Model {
			t.Fatal("provider leaked into model selector")
		}
	}
	if !found {
		t.Fatal(list)
	}
	if !s.videoModels.isSeedance("managed:v:" + g.Model) {
		t.Fatal("legacy references lost")
	}
	if s.routedRef("managed:v:"+g.Model, "video") != "route-video:"+g.Model {
		t.Fatal("legacy bypasses routing")
	}
	if s.videoModels.mediaPublicBase("route-video:"+g.Model) != "https://app.example.com" {
		t.Fatal("reference URL missing")
	}
}

func TestRouteReadProjectionPreservesStoredModel(t *testing.T) {
	s, _ := routeFixture(t)
	original := WorkflowDTO{Nodes: []NodeDTO{{Role: roleImage, Model: "managed-image:a:gpt-image-2"}, {Role: roleVideo, Model: "managed:v:seedance-2.0"}}}
	view := original
	s.projectRouteModels(&view)
	if view.Nodes[0].Model != "route-image:gpt-image-2" || original.Nodes[0].Model != "managed-image:a:gpt-image-2" || view.Nodes[1].Model != original.Nodes[1].Model {
		t.Fatalf("projection mutated storage or unrelated models: %+v %+v", view, original)
	}
}

func TestRouteSynchronousSuccessReceiptIsSettled(t *testing.T) {
	s, g := routeFixture(t)
	s.imageModels.managed[0].Protocol = "xuetianai"
	s.imageModels.managed[0].UnitPrice = "0.03"
	_, targets := s.routeCandidates("image", g.Model)
	if targets[0].Protocol != "xuetianai" || targets[0].UnitPrice != "0.03" {
		t.Fatal("protocol/price lost in routing")
	}
	receipts := []meter.Usage{}
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipts = append(receipts, u); return nil })
	e := s.executeRoute(ctx, "image", g.Model, func(c context.Context, p routeTarget) error {
		return meter.Observe(c, meter.Usage{Status: "succeeded", Settled: true, ActualCost: "0.03", CostSource: "configured_price"})
	})
	if e != nil || len(receipts) != 1 || !receipts[0].Settled || receipts[0].ActualCost != "0.03" {
		t.Fatalf("%+v %v", receipts, e)
	}
	calls := 0
	e = s.executeRoute(ctx, "image", g.Model, func(c context.Context, p routeTarget) error {
		calls++
		_ = meter.Observe(c, meter.Usage{Status: "succeeded", Settled: true, ActualCost: "0.03"})
		return providerfail.HTTP(401, true)
	})
	if e == nil || calls != 1 {
		t.Fatal("sync accepted result retried")
	}
}
