package app

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Exercise real StartRun, dependency scheduling, user gates and routed HTTP
// calls together; replacing resolve would bypass the admission mechanism.
func admissionRunFixture(t *testing.T, handler http.HandlerFunc) (*service, modelRoute) {
	t.Helper()
	s := newTestService(t)
	s.resolve = nil
	s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 1, PerProvider: 1})
	upstream := httptest.NewServer(handler)
	t.Cleanup(upstream.Close)
	s.textProviders = &textProviderRegistry{models: s.models, managed: []managedTextProvider{{
		ID: "admission-text", Name: "admission-fixture", Base: upstream.URL + "/v1", Key: "fixture-key", Enabled: true,
		Models: []string{"admission-model", "replacement-model"},
	}}}
	s.textProviders.syncModelsLocked()
	s.routes = &routeRegistry{Path: filepath.Join(t.TempDir(), "routes.json")}
	s.videoModels.routes = s.routes
	g, err := s.routes.Save(context.Background(), modelRoute{Kind: "text", Model: "admission-model", Name: "Admission integration", Enabled: true, Threshold: 5, Members: []routeMember{{Provider: "admission-text", Priority: 10}}})
	if err != nil {
		t.Fatal(err)
	}
	return s, g
}

func admissionWorkflow(t *testing.T, s *service, nodes []NodeDTO, edges []EdgeDTO) string {
	t.Helper()
	ctx := testWorkflowContext()
	f, err := s.Create(ctx, "Admission integration")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Save(ctx, f.Workflow.ID, SaveReq{Name: f.Workflow.Name, Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	return f.Workflow.ID
}

func admissionTextResponse(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": "generated result"}}}, "usage": map[string]int{"prompt_tokens": 2, "completion_tokens": 3, "total_tokens": 5}})
}

func waitAdmissionCount(t *testing.T, s *service, g modelRoute, expected int) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		got := s.routes.AdminView(g).ActiveRequests
		if got == expected {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("active requests = %d, want %d", got, expected)
		}
		time.Sleep(time.Millisecond)
	}
}

func TestAdmissionStartRunRetainsDependencyQueueAfterDisable(t *testing.T) {
	entered := make(chan struct{})
	proceed := make(chan struct{})
	var calls atomic.Int32
	var once sync.Once
	s, group := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			close(entered)
			select {
			case <-proceed:
			case <-r.Context().Done():
				return
			}
		}
		admissionTextResponse(w)
	})
	t.Cleanup(func() { once.Do(func() { close(proceed) }) })
	ctx := testWorkflowContext()
	// These historical aliases must share one group admission and avoid taking
	// a provider slot twice when the configured provider concurrency is one.
	refs := []string{"platform:admission-fixture:admission-model", "managed:admission-text:admission-model"}
	id := admissionWorkflow(t, s, []NodeDTO{{ID: "a", Title: "First", Input: "first", Model: refs[0]}, {ID: "b", Title: "Second", Input: "second", Model: refs[1]}}, []EdgeDTO{{From: "a", To: "b"}})
	newID := admissionWorkflow(t, s, []NodeDTO{{ID: "new", Title: "New", Input: "new", Model: "route-text:" + group.Model}}, nil)
	runID, err := s.StartRun(ctx, id, "a", "downstream")
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		_ = s.StopRun(ctx, id, runID)
		t.Fatal("first routed request did not start; provider gate may be acquired twice")
	}
	waitAdmissionCount(t, s, group, 2)
	status, _ := s.RunStatus(ctx, id, runID)
	if status.States["b"].Status != "queued" {
		t.Fatal("dependent node was not queued", status.States["b"])
	}
	group.Enabled = false
	group, err = s.routes.Save(ctx, group)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartRun(ctx, newID, "new", "single"); err == nil {
		t.Fatal("disabled route accepted a new workflow")
	}
	waitAdmissionCount(t, s, group, 2)
	blockedChange := group
	blockedChange.Model = "replacement-model"
	if _, err := s.routes.Save(ctx, blockedChange); err == nil {
		t.Fatal("changed model with accepted dependency requests")
	}
	once.Do(func() { close(proceed) })
	result := waitRunEnd(t, s, id, runID)
	if result.Status != "done" || calls.Load() != 2 {
		t.Fatal("accepted dependency queue did not continue after disabling", result, calls.Load())
	}
	waitAdmissionCount(t, s, group, 0)
	if !s.routes.AdminView(group).CanChangeModel {
		t.Fatal("completed disabled group did not unlock")
	}
	group.Model = "replacement-model"
	if _, err := s.routes.Save(ctx, group); err != nil {
		t.Fatal("drained disabled group cannot change model", err)
	}
	stored, err := s.repo.Load(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	for i, node := range stored.Workflow.Nodes {
		if node.Model != refs[i] || result.States[node.ID].InputSnapshot == nil || result.States[node.ID].InputSnapshot.Model != refs[i] {
			t.Fatal("model change rewrote workflow or history reference", node, result.States[node.ID])
		}
	}
	if _, err := s.StartRun(ctx, id, "a", "downstream"); err == nil || !strings.Contains(err.Error(), "重新选择模型") {
		t.Fatal("old workflow silently switched to replacement model", err)
	}
	if calls.Load() != 2 {
		t.Fatal("rejected old reference reached upstream")
	}
}

func TestAdmissionStartRunUserQueueContinuesOrReleasesOnCancel(t *testing.T) {
	for _, cancelRun := range []bool{false, true} {
		t.Run(map[bool]string{false: "continue", true: "cancel"}[cancelRun], func(t *testing.T) {
			var calls atomic.Int32
			s, group := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) { calls.Add(1); admissionTextResponse(w) })
			ctx := testWorkflowContext()
			u, _ := workflowUser(ctx)
			release, err := s.slots.acquire(ctx, u.ID, "")
			if err != nil {
				t.Fatal(err)
			}
			var once sync.Once
			freeSlot := func() { once.Do(release) }
			t.Cleanup(freeSlot)
			nodes := []NodeDTO{{ID: "node", Title: "Queued", Model: "route-text:" + group.Model, Input: "input"}}
			var edges []EdgeDTO
			if cancelRun {
				// This child never enters a worker when cancellation happens at
				// the shared user gate; final cleanup still owns its admission.
				nodes = append(nodes, NodeDTO{ID: "dependent", Title: "Not scheduled", Model: "route-text:" + group.Model})
				edges = []EdgeDTO{{From: "node", To: "dependent"}}
			}
			id := admissionWorkflow(t, s, nodes, edges)
			runID, err := s.StartRun(ctx, id, "node", "downstream")
			if err != nil {
				t.Fatal(err)
			}
			waitAdmissionCount(t, s, group, len(nodes))
			if calls.Load() != 0 {
				t.Fatal("user gate did not hold the admitted request")
			}
			group.Enabled = false
			if group, err = s.routes.Save(ctx, group); err != nil {
				t.Fatal(err)
			}
			if cancelRun {
				if err := s.StopRun(ctx, id, runID); err != nil {
					t.Fatal(err)
				}
			} else {
				freeSlot()
			}
			result := waitRunEnd(t, s, id, runID)
			wantStatus, wantCalls := "done", int32(1)
			if cancelRun {
				wantStatus, wantCalls = "stopped", 0
			}
			if result.Status != wantStatus || calls.Load() != wantCalls {
				t.Fatal("unexpected queue result", result.Status, calls.Load())
			}
			waitAdmissionCount(t, s, group, 0)
		})
	}
}

func TestAdmissionStartRunSkippedDescendantsAndRejectedRunReleaseAll(t *testing.T) {
	var calls atomic.Int32
	s, group := admissionRunFixture(t, func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte(`{"error":{"message":"fixture rejection"}}`))
	})
	ctx := testWorkflowContext()
	ref := "route-text:" + group.Model
	id := admissionWorkflow(t, s, []NodeDTO{{ID: "a", Title: "Fails", Model: ref, Input: "input"}, {ID: "b", Title: "Skipped", Model: ref, Input: "input"}}, []EdgeDTO{{From: "a", To: "b"}})
	runID, err := s.StartRun(ctx, id, "a", "downstream")
	if err != nil {
		t.Fatal(err)
	}
	result := waitRunEnd(t, s, id, runID)
	if result.Status != "failed" || result.States["b"].Error != "上游任务失败,已跳过" || calls.Load() != 1 {
		t.Fatal("failed dependency did not skip child", result, calls.Load())
	}
	waitAdmissionCount(t, s, group, 0)
	rejected := admissionWorkflow(t, s, []NodeDTO{{ID: "valid", Title: "Valid", Model: ref}, {ID: "invalid", Title: "Invalid", Model: "route-text:missing"}}, []EdgeDTO{{From: "valid", To: "invalid"}})
	if _, err := s.StartRun(ctx, rejected, "valid", "downstream"); err == nil {
		t.Fatal("partially admitted workflow with unavailable model was accepted")
	}
	waitAdmissionCount(t, s, group, 0)
	if calls.Load() != 1 {
		t.Fatal("rejected workflow called provider")
	}
}
