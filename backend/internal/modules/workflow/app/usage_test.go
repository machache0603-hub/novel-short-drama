package app

import (
	"backend/internal/modules/workflow/domain"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func enableUsage(t *testing.T, s *service) {
	t.Helper()
	store, err := repository.NewUsageStore(context.Background(), t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	s.usage = store
	registerUsageCleanup(t, s)
}
func registerUsageCleanup(t *testing.T, s *service) {
	t.Helper()
	t.Cleanup(func() {
		s.imageDeliveryLifecycle.Lock()
		s.imageDeliveryClosing = true
		if s.imageDeliveryCancel != nil {
			s.imageDeliveryCancel()
		}
		s.imageDeliveryLifecycle.Unlock()
		s.imageDeliveryWG.Wait()
	})
}
func usageList(t *testing.T, s *service) []domain.UsageRecord {
	t.Helper()
	page, err := s.usage.List(context.Background(), domain.UsageFilter{PageSize: 100})
	if err != nil {
		t.Fatal(err)
	}
	return page.List
}

func TestUsageRecordsWorkflowAndRejectedSubmissions(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	ctx := testWorkflowContext()
	f, err := s.Create(ctx, "记录测试")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.StartRun(ctx, f.Workflow.ID, "a", "downstream"); err == nil {
		t.Fatal("empty flow accepted")
	}
	nodes, edges := testGraph()
	if err = s.Save(ctx, f.Workflow.ID, SaveReq{Name: "记录测试", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	run := runToEnd(t, s, f.Workflow.ID)
	if run.Status != "done" {
		t.Fatal(run.Status)
	}
	list := usageList(t, s)
	if len(list) != 3 {
		t.Fatalf("expected 2 model calls and 1 rejection, got %d", len(list))
	}
	for _, r := range list {
		if r.Kind == "workflow" {
			if r.Status != "rejected" || r.Error == "" {
				t.Fatal(r)
			}
		} else if r.Status != "succeeded" || r.RunID != run.ID || r.StartedAt == "" || r.FinishedAt == "" {
			t.Fatal(r)
		}
	}
}

func TestUsageReceiptsAndSecretRedaction(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	trace, err := s.beginUsage(testWorkflowContext(), "video", "测试", "seedance", "wf", "node", "run")
	if err != nil {
		t.Fatal(err)
	}
	trace.provider("p", "https://example.com/v1", "custom-private-key")
	trace.receipt(meter.Usage{TaskID: "upstream-123", Status: "running", EstimatedCost: "1.2"})
	trace.finish("failed", errors.New(`HTTP 503 No available channel custom-private-key Authorization: Bearer token-secret sk-secretkey https://site.test/result?key=private data:image/png;base64,private`), &meter.Usage{Status: "refunded", ActualCost: "0", RefundedCost: "1.2", Settled: true}, true)
	record, err := s.usage.Get(context.Background(), trace.r.ID)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(record)
	for _, secret := range []string{"custom-private-key", "token-secret", "sk-secretkey", "?key=private", "base64,private"} {
		if strings.Contains(string(data), secret) {
			t.Fatal("leaked secret", secret)
		}
	}
	if record.Usage == nil || record.Usage.TaskID != "upstream-123" || record.Usage.RefundedCost != "1.2" || !record.WalletTracked || !strings.Contains(record.Error, "HTTP 503") {
		t.Fatal(record)
	}
}

func TestUsageAssistAndImageValidationFailure(t *testing.T) {
	s := newTestServiceWith(t, jsonProvider{})
	enableUsage(t, s)
	ctx := testWorkflowContext()
	if _, err := s.Assist(ctx, AssistReq{Mode: "node", Prompt: "测试"}); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, "wf_missing", "img"); err == nil {
		t.Fatal("missing workflow accepted")
	}
	list := usageList(t, s)
	if len(list) != 2 {
		t.Fatal(list)
	}
	if list[0].Kind != "image" || list[0].Status != "rejected" || list[1].Kind != "assist" || list[1].Status != "succeeded" {
		t.Fatal(list)
	}
}

func TestUsageAdminRoutes(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	trace, _ := s.beginUsage(testWorkflowContext(), "text", "test", "model", "", "", "")
	trace.finish("succeeded", nil, nil, false)
	m := &Module{svc: s}
	mux := http.NewServeMux()
	m.registerUsageAdminRoutes(mux)
	for _, test := range []struct {
		role, path string
		want       int
	}{{"", "/api/admin/usage-records", 401}, {"user", "/api/admin/usage-records", 403}, {"user", "/api/admin/usage-records/" + trace.r.ID, 403}, {"admin", "/api/admin/usage-records", 200}, {"admin", "/api/admin/usage-records/" + trace.r.ID, 200}, {"admin", "/api/admin/usage-records?status=invalid", 400}, {"admin", "/api/admin/usage-records?userId=-1", 400}, {"admin", "/api/admin/usage-records?pageSize=101", 400}, {"admin", "/api/admin/usage-records?from=2026-10-14T00:00:00Z&to=2026-10-13T00:00:00Z", 400}, {"admin", "/api/admin/usage-records/ur_missing", 404}} {
		r := httptest.NewRequest("GET", test.path, nil)
		if test.role != "" {
			r = r.WithContext(ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: 999, Role: test.role}))
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != test.want {
			t.Fatalf("%s %s = %d %s", test.role, test.path, w.Code, w.Body.String())
		}
	}
}

func TestUsageHistoryImportIsIdempotent(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	ctx := testWorkflowContext()
	f, _ := s.Create(ctx, "历史")
	nodes, edges := testGraph()
	if err := s.Save(ctx, f.Workflow.ID, SaveReq{Name: "历史", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	// 模拟旧版本：执行时不写独立记录。
	store := s.usage
	s.usage = nil
	runToEnd(t, s, f.Workflow.ID)
	s.usage = store
	fs := s.repo.(*fsRepository)
	if err := s.importUsageHistory(ctx, fs, nil); err != nil {
		t.Fatal(err)
	}
	first := usageList(t, s)
	if len(first) != 2 {
		t.Fatal(first)
	}
	if err := s.importUsageHistory(ctx, fs, nil); err != nil {
		t.Fatal(err)
	}
	if len(usageList(t, s)) != 2 || !first[0].Historical {
		t.Fatal("history duplicated or unmarked")
	}
}

type usageWaitingProvider struct{ started chan struct{} }

func (p usageWaitingProvider) Name() string { return "waiting" }
func (p usageWaitingProvider) Generate(ctx context.Context, _, _ string) (string, int, error) {
	select {
	case p.started <- struct{}{}:
	default:
	}
	<-ctx.Done()
	return "", 0, ctx.Err()
}

func TestUsageCancellationIncludesWaitingNodes(t *testing.T) {
	p := usageWaitingProvider{started: make(chan struct{}, 1)}
	s := newTestServiceWith(t, p)
	enableUsage(t, s)
	ctx := testWorkflowContext()
	f, _ := s.Create(ctx, "取消")
	nodes := []NodeDTO{{ID: "a", Title: "A", Input: "first"}, {ID: "b", Title: "B", Input: "second"}}
	if err := s.Save(ctx, f.Workflow.ID, SaveReq{Name: "取消", Nodes: nodes, Edges: []EdgeDTO{{From: "a", To: "b"}}}); err != nil {
		t.Fatal(err)
	}
	id, err := s.StartRun(ctx, f.Workflow.ID, "a", "downstream")
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-p.started:
	case <-time.After(3 * time.Second):
		t.Fatal("not started")
	}
	if err = s.StopRun(ctx, f.Workflow.ID, id); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline); {
		list := usageList(t, s)
		run, _ := s.RunStatus(ctx, f.Workflow.ID, id)
		if run.Status != "running" && len(list) == 2 && list[0].Status == "cancelled" && list[1].Status == "cancelled" {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal(usageList(t, s))
}

func TestUsageRuntimeFailureAndRefund(t *testing.T) {
	for _, kind := range []string{"video", "image"} {
		t.Run(kind, func(t *testing.T) {
			s := newTestService(t)
			enableUsage(t, s)
			ctx := testWorkflowContext()
			s.billing = &recordingBilling{completed: make(chan billingCompletion, 8), refundUsage: meter.Usage{TaskID: "task_refund", Status: "refunded", ActualCost: "0", RefundedCost: "1.2", Settled: true}}
			s.assetSink = &versionAssetSink{}
			g := billedTestGenerator{receipt: &meter.Usage{TaskID: "task_refund", Status: "running", EstimatedCost: "1.2"}, err: errors.New("HTTP 503 No available channel")}
			if kind == "video" {
				s.resolveVideo = func(string) videoGenerator { return g }
				n := NodeDTO{ID: "video", Title: "视频失败", Role: roleVideo, Model: "mock", Input: "视频"}
				r := &liveRun{id: "run", ownerID: 1, states: map[string]*NodeRunDTO{n.ID: {}}, stateVersions: map[string]uint64{}}
				if err := s.prepareRunUsage(ctx, WorkflowDTO{ID: "wf", Nodes: []NodeDTO{n}}, r, nil); err != nil {
					t.Fatal(err)
				}
				s.runNode(ctx, n, nil, map[string]NodeDTO{n.ID: n}, r, make(chan string, 1))
			} else {
				s.assets = &imageTestAssets{}
				s.routes = &routeRegistry{Path: filepath.Join(t.TempDir(), "routes.json"), Groups: []modelRoute{{Name: "图片", Kind: "image", Model: "gpt-image-2", Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
				s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Name: "易红", Base: "https://example.com", Key: "image-key-secret", Enabled: true, Models: []string{"gpt-image-2"}}}}
				s.imageFactory = func(string, string) (imagegen.Generator, error) { return g, nil }
				f, _ := s.Create(ctx, "图片失败")
				n := NodeDTO{ID: "img", Title: "图片失败", Role: roleImage, Model: "route-image:gpt-image-2", Input: "image"}
				if err := s.Save(ctx, f.Workflow.ID, SaveReq{Name: "图片失败", Nodes: []NodeDTO{n}}); err != nil {
					t.Fatal(err)
				}
				if err := s.GenerateImage(ctx, f.Workflow.ID, n.ID); err != nil {
					t.Fatal(err)
				}
				for deadline := time.Now().Add(3 * time.Second); time.Now().Before(deadline) && s.imageJobRunning(1, f.Workflow.ID, n.ID); {
					time.Sleep(time.Millisecond)
				}
			}
			list := usageList(t, s)
			if len(list) != 1 {
				t.Fatal(list)
			}
			r := list[0]
			if r.Status != "failed" || !strings.Contains(r.Error, "No available channel") || r.Usage == nil || r.Usage.RefundedCost != "1.2" || !r.WalletTracked {
				t.Fatal(r)
			}
		})
	}
}
