package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/synctest"
)

func imageLimitValue[T any](value T) *T { return &value }

func TestImageReferenceCapabilitiesIntersectEnabledProvidersAndFreezeAdmission(t *testing.T) {
	s, _ := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
	p := s.imageModels.managed[0]
	p.ID = "second"
	p.ReferenceLimits = &contract.ImageReferenceLimits{MaxReferences: imageLimitValue(20), MaxImageBytes: imageLimitValue(int64(30 << 20)), MaxTotalBytes: imageLimitValue(int64(120 << 20))}
	s.imageModels.managed[0].ReferenceLimits = &contract.ImageReferenceLimits{MaxReferences: imageLimitValue(32), MaxImageBytes: imageLimitValue(int64(60 << 20)), MaxTotalBytes: imageLimitValue(int64(70 << 20))}
	s.imageModels.managed = append(s.imageModels.managed, p)
	s.routes.Groups[0].Members = append(s.routes.Groups[0].Members, routeMember{Provider: p.ID})
	list, err := s.ImageModels(testWorkflowContext())
	if err != nil {
		t.Fatal(err)
	}
	bounds := list.List[0].Capabilities.ReferenceLimits
	if bounds == nil || bounds.MaxReferences != 20 || bounds.MaxImageBytes != 30<<20 || bounds.MaxTotalBytes != 70<<20 || list.List[0].Capabilities.MaxReferences != 20 {
		t.Fatal(bounds)
	}
	a, err := s.admitRoute("image", "gpt-image-2")
	if err != nil {
		t.Fatal(err)
	}
	defer a.release()
	*s.imageModels.managed[0].ReferenceLimits.MaxReferences = 1
	*s.imageModels.managed[1].ReferenceLimits.MaxImageBytes = 10 << 20
	old := imageRouteReferenceLimits(a.targets, "gpt-image-2")
	if old.MaxReferences != 20 || old.MaxImageBytes != 30<<20 {
		t.Fatal("admitted config changed", old)
	}
	list, err = s.ImageModels(testWorkflowContext())
	if err != nil || list.List[0].Capabilities.ReferenceLimits.MaxReferences != 1 || list.List[0].Capabilities.ReferenceLimits.MaxImageBytes != 10<<20 {
		t.Fatal("new request not immediately updated", err, list)
	}
	s.imageModels.managed[1].Enabled = false
	list, _ = s.ImageModels(testWorkflowContext())
	if list.List[0].Capabilities.ReferenceLimits.MaxImageBytes != 60<<20 {
		t.Fatal("disabled channel still restricted route")
	}
}

func TestImageReferenceProviderHTTPValidationResetAndRevision(t *testing.T) {
	s := newTestService(t)
	s.imageModels = &imageModelRegistry{managedStore: &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}}
	p := managedImageProvider{Name: "configured", Base: "https://images.example.com", Key: "keep-original-key", Protocol: imagegen.ProtocolTasks, Models: []string{"gpt-image-2"}}
	view, err := s.imageModels.saveManaged(context.Background(), "", p)
	if err != nil {
		t.Fatal(err)
	}
	_ = s.imageModels.enableManaged(context.Background(), view.ID, true)
	mux := http.NewServeMux()
	(&Module{svc: s}).registerImageAdminRoutes(mux)
	save := func(limits any, revision string, include bool) *httptest.ResponseRecorder {
		t.Helper()
		body := map[string]any{"name": "configured", "base": p.Base, "key": "", "models": p.Models, "protocol": p.Protocol}
		if include {
			body["referenceLimits"] = limits
		}
		if revision != "" {
			body["revision"] = revision
		}
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(http.MethodPut, "/api/admin/image-providers/"+view.ID, bytes.NewReader(raw))
		req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: 1, Role: "admin"}))
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, req)
		return w
	}
	bad := save(map[string]any{"maxReferences": 33}, view.Revision, true)
	if bad.Code != 400 || !strings.Contains(bad.Body.String(), "1～32") {
		t.Fatal(bad.Code, bad.Body.String())
	}
	good := save(map[string]any{"maxReferences": 32, "autoCompress": false}, view.Revision, true)
	if good.Code != 200 || strings.Contains(good.Body.String(), p.Key) {
		t.Fatal(good.Code, good.Body.String())
	}
	current := s.imageModels.adminList()[0]
	if current.ReferenceLimitsDefault || current.EffectiveReferenceLimits.MaxReferences != 32 || current.EffectiveReferenceLimits.AutoCompress {
		t.Fatal(current)
	}
	if stale := save(nil, view.Revision, true); stale.Code != 409 {
		t.Fatal("stale draft overwrote limits", stale.Code, stale.Body.String())
	}
	if missing := save(nil, "", true); missing.Code != 409 {
		t.Fatal("missing revision reset custom limits", missing.Code)
	}
	if legacy := save(nil, "", false); legacy.Code != 200 {
		t.Fatal("legacy client no longer compatible", legacy.Code, legacy.Body.String())
	}
	if s.imageModels.managed[0].ReferenceLimits == nil || s.imageModels.managed[0].Key != p.Key || !s.imageModels.managed[0].Enabled {
		t.Fatal("legacy save changed current settings")
	}
	current = s.imageModels.adminList()[0]
	if reset := save(map[string]any{}, current.Revision, true); reset.Code != 200 {
		t.Fatal(reset.Code, reset.Body.String())
	}
	if !s.imageModels.adminList()[0].ReferenceLimitsDefault || s.imageModels.managed[0].ReferenceLimits != nil {
		t.Fatal("empty reset did not restore defaults")
	}
}

func TestImageReferenceRawAndBodyLimitsRejectBeforeWalletAndSkipCandidate(t *testing.T) {
	for _, rejectAll := range []bool{false, true} {
		t.Run(map[bool]string{false: "skip-incompatible", true: "reject-all-before-hold"}[rejectAll], func(t *testing.T) {
			s, captured := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
			s.routes.Path = filepath.Join(t.TempDir(), "routes.json")
			assets := newReferenceContractAssets(t)
			assets.files["own"] = append(assets.files["own"], make([]byte, 900<<10)...)
			s.assets = assets
			billing := &imageQuoteBilling{}
			s.billing = billing
			first := &s.imageModels.managed[0]
			first.ReferenceLimits = &contract.ImageReferenceLimits{MaxRequestBytes: imageLimitValue(int64(1 << 20)), AutoCompress: imageLimitValue(false)}
			second := *first
			second.ID = "second"
			second.Base = "https://second.example.com"
			second.ReferenceLimits = &contract.ImageReferenceLimits{MaxRequestBytes: imageLimitValue(int64(2 << 20)), AutoCompress: imageLimitValue(false)}
			if rejectAll {
				second.ReferenceLimits.MaxRequestBytes = imageLimitValue(int64(1 << 20))
			}
			s.imageModels.managed = append(s.imageModels.managed, second)
			s.routes.Groups[0].Members = append(s.routes.Groups[0].Members, routeMember{Provider: "second", Priority: 2})
			var called []string
			s.imageFactory = func(base, _ string) (imagegen.Generator, error) { called = append(called, base); return captured, nil }
			ctx := testWorkflowContext()
			wf, node := makeSubmissionNode(t, s)
			f, _ := s.loadDefinition(ctx, wf)
			f.Workflow.Nodes[0].Image.References = []AttachmentDTO{referenceAttachment("own")}
			if err := s.storeDefinition(ctx, f); err != nil {
				t.Fatal(err)
			}
			err := s.GenerateImage(ctx, wf, node)
			if rejectAll {
				if err == nil || !strings.Contains(err.Error(), "1MB") || len(called) != 0 || len(billing.begins) != 0 {
					t.Fatal("rejection after wallet/request", err, called, billing.begins)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			waitReferenceContractGeneration(t, s, wf, node)
			request := <-captured
			if len(called) != 1 || called[0] != second.Base || request.ReferenceLimits.MaxRequestBytes != 2<<20 {
				t.Fatal("wrong fallback", called, request.ReferenceLimits)
			}
			billing.quoteMu.Lock()
			defer billing.quoteMu.Unlock()
			if len(billing.begins) != 1 || len(billing.reserves) != 1 {
				t.Fatal("skipped candidate held wallet", billing.begins, billing.reserves)
			}
		})
	}
	s, _ := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
	assets := newReferenceContractAssets(t)
	assets.files["own"] = append(assets.files["own"], make([]byte, 1<<20)...)
	s.assets = assets
	limits := contract.DefaultImageReferenceLimits(1, true)
	limits.MaxImageBytes = 1 << 20
	limits.MaxTotalBytes = 2 << 20
	if _, err := s.queuedImageReferences(testWorkflowContext(), []AttachmentDTO{referenceAttachment("own")}, limits); err == nil || !strings.Contains(err.Error(), "1MB") {
		t.Fatal("queued read still uses old bound", err)
	}
	s.imageModels.managed[0].ReferenceLimits = &contract.ImageReferenceLimits{MaxImageBytes: imageLimitValue(int64(1 << 20)), MaxTotalBytes: imageLimitValue(int64(2 << 20)), CompressionThresholdBytes: imageLimitValue(int64(256 << 10))}
	billing := &imageQuoteBilling{}
	s.billing = billing
	wf, node := makeSubmissionNode(t, s)
	f, _ := s.loadDefinition(testWorkflowContext(), wf)
	f.Workflow.Nodes[0].Image.References = []AttachmentDTO{referenceAttachment("own")}
	_ = s.storeDefinition(testWorkflowContext(), f)
	if err := s.GenerateImage(testWorkflowContext(), wf, node); err == nil || !strings.Contains(err.Error(), "1MB") || len(billing.begins) != 0 {
		t.Fatal("admission raw size not enforced before hold", err)
	}
}

func TestImageReferenceAcceptedQueueKeepsOriginalProviderLimits(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s, captured := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
		s.routes.Path = filepath.Join(t.TempDir(), "routes.json")
		s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 1, PerProvider: 1})
		release, err := s.slots.acquire(testWorkflowContext(), 1, "")
		if err != nil {
			t.Fatal(err)
		}
		assets := newReferenceContractAssets(t)
		assets.files["own"] = append(assets.files["own"], make([]byte, 1500<<10)...)
		s.assets = assets
		s.imageModels.managed[0].ReferenceLimits = &contract.ImageReferenceLimits{AutoCompress: imageLimitValue(false)}
		wf, node := makeSubmissionNode(t, s)
		f, _ := s.loadDefinition(testWorkflowContext(), wf)
		f.Workflow.Nodes[0].Image.References = []AttachmentDTO{referenceAttachment("own")}
		_ = s.storeDefinition(testWorkflowContext(), f)
		if err = s.GenerateImage(testWorkflowContext(), wf, node); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		s.imageModels.mu.Lock()
		s.imageModels.managed[0].ReferenceLimits = &contract.ImageReferenceLimits{MaxImageBytes: imageLimitValue(int64(1 << 20)), CompressionThresholdBytes: imageLimitValue(int64(256 << 10)), MaxRequestBytes: imageLimitValue(int64(1 << 20))}
		s.imageModels.mu.Unlock()
		release()
		synctest.Wait()
		select {
		case request := <-captured:
			if request.ReferenceLimits.MaxImageBytes != 50<<20 || request.ReferenceLimits.MaxRequestBytes != 48<<20 || request.ReferenceLimits.AutoCompress {
				t.Fatal("queued task changed", request.ReferenceLimits)
			}
		default:
			t.Fatal("old queue was rejected by new limits")
		}
	})
}

func TestRoutedImageReferenceRecheckSkipsCandidateWithoutHealthFailure(t *testing.T) {
	s, captured := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
	s.routes.Path = filepath.Join(t.TempDir(), "routes.json")
	first := s.imageModels.managed[0]
	first.ReferenceLimits = &contract.ImageReferenceLimits{MaxImageBytes: imageLimitValue(int64(1 << 20)), CompressionThresholdBytes: imageLimitValue(int64(256 << 10))}
	second := first
	second.ID = "second"
	second.Base = "https://second.example.com"
	second.ReferenceLimits = nil
	s.imageModels.managed = []managedImageProvider{first, second}
	s.routes.Groups[0].Members = append(s.routes.Groups[0].Members, routeMember{Provider: second.ID, Priority: 2})
	assets := newReferenceContractAssets(t)
	data := append(bytes.Clone(assets.files["own"]), make([]byte, 1100<<10)...)
	var called []string
	s.imageFactory = func(base, _ string) (imagegen.Generator, error) { called = append(called, base); return captured, nil }
	_, err := (routedImage{s: s, model: "gpt-image-2"}).Generate(testWorkflowContext(), imagegen.RequestDTO{Model: "gpt-image-2", Prompt: "fixture", References: []imagegen.ReferenceDTO{{Data: data}}})
	if err != nil || len(called) != 1 || called[0] != second.Base {
		t.Fatal(err, called)
	}
	request := <-captured
	if request.ReferenceLimits.MaxImageBytes != 50<<20 {
		t.Fatal(request.ReferenceLimits)
	}
	for _, member := range s.routes.List()[0].Members {
		if member.Provider == first.ID && (member.Failures != 0 || member.LastError != "" || member.Blocked) {
			t.Fatal("local limit changed upstream health", member)
		}
	}
}
