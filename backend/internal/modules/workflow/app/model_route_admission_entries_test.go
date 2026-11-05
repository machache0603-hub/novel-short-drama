package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
)

func TestAdmissionImageAcceptedBeforeUserQueueAndFinishesWhenDisabled(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s, g := routeFixture(t)
		ctx := testWorkflowContext()
		s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 1, PerProvider: 1})
		release, err := s.slots.acquire(ctx, 1, "")
		if err != nil {
			t.Fatal(err)
		}
		s.assets = &imageTestAssets{}
		s.assetSink = &versionAssetSink{}
		calls := make(captureImageGenerator, 2)
		s.imageFactory = func(string, string) (imagegen.Generator, error) { return calls, nil }
		wf, _ := s.Create(ctx, "images")
		n := imageFixture()
		n.Model = "route-image:" + g.Model
		n.Image = &ImageConfigDTO{Prompt: new("draw a cat")}
		other := n
		other.ID = "other"
		if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "images", Nodes: []NodeDTO{n, other}}); err != nil {
			t.Fatal(err)
		}
		if err := s.GenerateImage(ctx, wf.Workflow.ID, n.ID); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if v := s.routes.AdminView(g); v.ActiveRequests != 1 {
			t.Fatal("image not counted before user queue", v)
		}
		g.Enabled = false
		g, err = s.routes.Save(ctx, g)
		if err != nil {
			t.Fatal(err)
		}
		if err := s.GenerateImage(ctx, wf.Workflow.ID, other.ID); err == nil {
			t.Fatal("disabled image route accepted new work")
		}
		release()
		synctest.Wait()
		if len(calls) != 1 {
			t.Fatal("accepted image did not finish", len(calls))
		}
		result, err := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
		if err != nil || result.ImageGeneration.Status != "succeeded" || s.routes.AdminView(g).ActiveRequests != 0 {
			t.Fatal("image completion did not drain", result.ImageGeneration, err)
		}
	})
}

func TestAdmissionAssistAndClassificationCountProviderQueueAndCancel(t *testing.T) {
	for _, req := range []AssistReq{{Mode: "polish", Model: "route-text:deepseek-chat", Instr: "text"}, {Mode: "classify-preset-kind", Prompt: `[{"index":1,"name":"garden"}]`}} {
		t.Run(req.Mode, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				s := newTestService(t)
				s.resolve = nil
				s.routes = &routeRegistry{Path: filepath.Join(t.TempDir(), "routes.json")}
				s.textProviders = &textProviderRegistry{models: s.models, managed: []managedTextProvider{{ID: "p", Name: "text", Base: "https://text.example.com", Key: "fixture", Models: []string{"deepseek-chat"}, Enabled: true}}}
				g, err := s.routes.Save(context.Background(), modelRoute{Name: "text", Kind: "text", Model: "deepseek-chat", Enabled: true, Members: []routeMember{{Provider: "p", Priority: 1}}})
				if err != nil {
					t.Fatal(err)
				}
				s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 1, PerProvider: 1})
				release, err := s.slots.acquireProvider(context.Background(), "https://text.example.com")
				if err != nil {
					t.Fatal(err)
				}
				defer release()
				ctx, cancel := context.WithCancel(testWorkflowContext())
				defer cancel()
				done := make(chan error, 1)
				go func() { _, err := s.Assist(ctx, req); done <- err }()
				synctest.Wait()
				if v := s.routes.AdminView(g); v.ActiveRequests != 1 {
					t.Fatal("assist not admitted before provider queue", v)
				}
				g.Enabled = false
				g, err = s.routes.Save(context.Background(), g)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := s.Assist(testWorkflowContext(), req); err == nil {
					t.Fatal("disabled route accepted new assist")
				}
				cancel()
				if err := <-done; !errors.Is(err, context.Canceled) {
					t.Fatal(err)
				}
				if v := s.routes.AdminView(g); v.ActiveRequests != 0 || !v.CanChangeModel {
					t.Fatal("cancelled assist leaked admission", v)
				}
			})
		})
	}
}

func TestAdmissionVideoReferencesAndValidationUseAcceptedSnapshot(t *testing.T) {
	s, g := miaowuRuntimeFixture(t)
	ctx := testWorkflowContext()
	user, _ := ctxutil.CurrentUser(ctx)
	s.assets = &referenceAssetReader{owner: user.ID}
	s.videoLinks = newVideoAssetLinks(s.assets)
	a, err := s.admitRoute("video", g.Model)
	if err != nil {
		t.Fatal(err)
	}
	defer a.release()
	ctx = withAdmission(ctx, a)
	g.Enabled = false
	if _, err := s.routes.Save(ctx, g); err != nil {
		t.Fatal(err)
	}
	s.videoModels.managed[0].PublicBase = "https://changed.example.com"
	s.videoModels.managed[0].Enabled = false
	n := NodeDTO{ID: "video", Role: roleVideo, Model: "route-video:" + g.Model, Video: &VideoParamsDTO{Mode: "omni", DurationSec: 5}, Attachments: []AttachmentDTO{{AssetID: "owned", Name: "ref.png", Kind: "img"}}}
	if err := videoConfigError(ctx, s.videoProviderFor(ctx, n.Model)); err != nil {
		t.Fatal("disabled group broke accepted config", err)
	}
	req := taskRequest(n, "run")
	if err := s.prepareVideoReferences(ctx, n, nil, nil, &req); err != nil {
		t.Fatal(err)
	}
	if len(req.Images) != 1 || len(req.Images[0].Data) != 0 || !strings.HasPrefix(req.Images[0].URL, "https://app.example.com/") {
		t.Fatal("accepted video lost original reference source", req.Images)
	}
}

func TestAdmissionRejectsMismatchedModelReferences(t *testing.T) {
	s, g := miaowuRuntimeFixture(t)
	a, err := s.admitRoute("video", g.Model)
	if err != nil {
		t.Fatal(err)
	}
	defer a.release()
	ctx := withAdmission(testWorkflowContext(), a)
	for _, ref := range []string{"route-video:another-model", "user:someone", ""} {
		if _, err := s.admitRouteRef(ctx, "video", ref); err == nil {
			t.Fatal("reused wrong admission", ref)
		}
		if err := videoConfigError(ctx, s.videoProviderFor(ctx, ref)); err == nil {
			t.Fatal("silently changed video model", ref)
		}
	}
	ctx = context.WithValue(ctx, runRouteAdmissionsKey{}, map[string]*routeAdmission{})
	if admissionFrom(nodeAdmissionContext(ctx, "unrelated"), "video") != nil {
		t.Fatal("node inherited unrelated admission")
	}
}

func TestAdmissionAdminHTTPModelChangeRequiresDisabledAndDrained(t *testing.T) {
	s, g := routeFixture(t)
	mux := http.NewServeMux()
	(&Module{svc: s}).registerRouteAdmin(mux)
	send := func(group modelRoute) *httptest.ResponseRecorder {
		body, _ := json.Marshal(group)
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodPut, "/api/admin/model-routes/"+group.ID, strings.NewReader(string(body))).WithContext(concurrencyAdminContext()))
		return res
	}
	changed := g
	changed.Model = "b/gpt-image-2"
	changed.Enabled = false
	if res := send(changed); res.Code != 400 {
		t.Fatal("changed active group", res.Code, res.Body.String())
	}
	g.Enabled = false
	if _, err := s.routes.Save(context.Background(), g); err != nil {
		t.Fatal(err)
	}
	g = s.routes.List()[0]
	changed = g
	changed.Model = "b/gpt-image-2"
	res := send(changed)
	if res.Code != 200 {
		t.Fatal(res.Code, res.Body.String())
	}
	var payload struct {
		Data struct {
			Model          string
			Enabled        bool
			ActiveRequests int
			CanChangeModel bool
		}
	}
	if err := json.Unmarshal(res.Body.Bytes(), &payload); err != nil || payload.Data.Model != changed.Model || payload.Data.Enabled || !payload.Data.CanChangeModel {
		t.Fatal(payload, err)
	}
	if _, err := s.admitRoute("image", g.Model); err == nil {
		t.Fatal("old reference accepted after model replacement")
	}
}
