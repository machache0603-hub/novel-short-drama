package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/errs"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func configureTestUserConcurrency(t *testing.T, s *service) {
	configureTestConcurrency(t, s)
	s.userConcurrencyStore = &repository.UserConcurrencyStore{Path: filepath.Join(t.TempDir(), "users.json")}
	s.requireExistingUser = func(_ context.Context, id int64) error {
		if id != 1 && id != 2 {
			return errs.NotFound(20001, "用户不存在")
		}
		return nil
	}
}

func TestUserConcurrencyAdminHTTP(t *testing.T) {
	s := newTestService(t)
	configureTestUserConcurrency(t, s)
	mux := http.NewServeMux()
	(&Module{svc: s}).registerConcurrencyAdminRoutes(mux)
	for _, tc := range []struct {
		name, method, url, body string
		ctx                     context.Context
		status                  int
	}{
		{"anonymous", "GET", "/users?ids=1", "", context.Background(), 401},
		{"user read", "GET", "/users?ids=1", "", testWorkflowContext(), 403},
		{"user write", "PUT", "/users/1", `{"limit":4,"revision":0}`, testWorkflowContext(), 403},
		{"batch defaults", "GET", "/users?ids=1,2", "", concurrencyAdminContext(), 200},
		{"missing ids", "GET", "/users", "", concurrencyAdminContext(), 400},
		{"invalid ids", "GET", "/users?ids=1,-1", "", concurrencyAdminContext(), 400},
		{"too many ids", "GET", "/users?ids=" + strings.Repeat("1,", 100) + "2", "", concurrencyAdminContext(), 400},
		{"unknown user", "PUT", "/users/99", `{"limit":4,"revision":0}`, concurrencyAdminContext(), 404},
		{"missing limit", "PUT", "/users/1", `{"revision":0}`, concurrencyAdminContext(), 400},
		{"missing revision", "PUT", "/users/1", `{"limit":4}`, concurrencyAdminContext(), 400},
		{"null", "PUT", "/users/1", `null`, concurrencyAdminContext(), 400},
		{"null limit", "PUT", "/users/1", `{"limit":null,"revision":0}`, concurrencyAdminContext(), 400},
		{"negative", "PUT", "/users/1", `{"limit":-1,"revision":0}`, concurrencyAdminContext(), 400},
		{"too high", "PUT", "/users/1", `{"limit":65,"revision":0}`, concurrencyAdminContext(), 400},
		{"fraction", "PUT", "/users/1", `{"limit":1.5,"revision":0}`, concurrencyAdminContext(), 400},
		{"unknown field", "PUT", "/users/1", `{"limit":4,"revision":0,"userId":2}`, concurrencyAdminContext(), 400},
		{"trailing json", "PUT", "/users/1", `{"limit":4,"revision":0}{}`, concurrencyAdminContext(), 400},
		{"save", "PUT", "/users/1", `{"limit":4,"revision":0}`, concurrencyAdminContext(), 200},
		{"stale", "PUT", "/users/1", `{"limit":2,"revision":0}`, concurrencyAdminContext(), 409},
		{"reset", "PUT", "/users/1", `{"limit":0,"revision":1}`, concurrencyAdminContext(), 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, "/api/admin/workflow-concurrency"+tc.url, strings.NewReader(tc.body)).WithContext(tc.ctx)
			res := httptest.NewRecorder()
			mux.ServeHTTP(res, req)
			if res.Code != tc.status {
				t.Fatalf("got %d want %d: %s", res.Code, tc.status, res.Body.String())
			}
		})
	}
}

func TestUserConcurrencyDefaultsRestartAndReset(t *testing.T) {
	root := t.TempDir()
	ctx := concurrencyAdminContext()
	start := func() *service {
		t.Helper()
		m, err := New(root, nil, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), nil, nil, nil, nil, RunLimitsDTO{PerUser: 8, PerProvider: 4})
		if err != nil {
			t.Fatal(err)
		}
		m.SetUserValidator(func(context.Context, int64) error { return nil })
		return m.svc
	}
	s := start()
	saved, err := s.UpdateUserConcurrency(ctx, 1, domain.UserConcurrencyOverride{Limit: 12})
	if err != nil || saved.EffectiveLimit != 12 || saved.DefaultLimit != 8 {
		t.Fatal(saved, err)
	}
	if _, err = s.UpdateConcurrencySettings(ctx, ConcurrencySettingsDTO{PerUser: 3, PerProvider: 4}); err != nil {
		t.Fatal(err)
	}
	s = start()
	values, err := s.UserConcurrencySettings(ctx, []int64{1, 2})
	if err != nil || values[0].EffectiveLimit != 12 || values[1].EffectiveLimit != 3 || values[1].Limit != 0 {
		t.Fatal(values, err)
	}
	saved, err = s.UpdateUserConcurrency(ctx, 1, domain.UserConcurrencyOverride{Limit: 0, Revision: saved.Revision})
	if err != nil || saved.EffectiveLimit != 3 {
		t.Fatal(saved, err)
	}
	s = start()
	if _, err = s.UpdateConcurrencySettings(ctx, ConcurrencySettingsDTO{PerUser: 6, PerProvider: 4, Revision: 1}); err != nil {
		t.Fatal(err)
	}
	values, err = s.UserConcurrencySettings(ctx, []int64{1, 2})
	if err != nil || values[0].EffectiveLimit != 6 || values[1].EffectiveLimit != 6 {
		t.Fatal(values, err)
	}
}

type failedUserConcurrencyStore struct{ err error }

func (f failedUserConcurrencyStore) Load(context.Context) (map[int64]domain.UserConcurrencyOverride, error) {
	return nil, f.err
}
func (f failedUserConcurrencyStore) Save(context.Context, int64, domain.UserConcurrencyOverride) (domain.UserConcurrencyOverride, error) {
	return domain.UserConcurrencyOverride{}, f.err
}

func TestUserConcurrencySaveFailure(t *testing.T) {
	s := newTestService(t)
	configureTestUserConcurrency(t, s)
	before, changed := s.slots.UserSnapshot(1)
	failure := errors.New("disk full")
	s.userConcurrencyStore = failedUserConcurrencyStore{failure}
	if _, err := s.UpdateUserConcurrency(concurrencyAdminContext(), 1, domain.UserConcurrencyOverride{Limit: 12}); !errors.Is(err, failure) {
		t.Fatal(err)
	}
	after, _ := s.slots.UserSnapshot(1)
	if before != after {
		t.Fatal("failed save changed limit")
	}
	select {
	case <-changed:
		t.Fatal("failed save notified waiters")
	default:
	}
}

func TestUserConcurrencyUpdateStartsQueuedNodesInActiveRun(t *testing.T) {
	p := concurrencyBlockingProvider{started: make(chan struct{}, 2), finish: make(chan struct{})}
	s := newTestServiceWith(t, p)
	configureTestUserConcurrency(t, s)
	ctx := concurrencyAdminContext()
	saved, err := s.UpdateConcurrencySettings(ctx, ConcurrencySettingsDTO{PerUser: 1, PerProvider: 4})
	if err != nil {
		t.Fatal(err)
	}
	userCtx := testWorkflowContext()
	wf, err := s.Create(userCtx, "动态并发")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Save(userCtx, wf.Workflow.ID, SaveReq{Name: "动态并发", Nodes: []NodeDTO{{ID: "root", IO: true, Input: "input"}, {ID: "a", Title: "a", Input: "a"}, {ID: "b", Title: "b", Input: "b"}}, Edges: []EdgeDTO{{From: "root", To: "a"}, {From: "root", To: "b"}}}); err != nil {
		t.Fatal(err)
	}
	runID, err := s.StartRun(userCtx, wf.Workflow.ID, "root", "downstream")
	if err != nil {
		t.Fatal(err)
	}
	defer close(p.finish)
	select {
	case <-p.started:
	case <-time.After(3 * time.Second):
		t.Fatal("首个节点未执行")
	}
	select {
	case <-p.started:
		t.Fatal("初始并发限制未生效")
	case <-time.After(30 * time.Millisecond):
	}
	_ = saved
	if _, err := s.UpdateUserConcurrency(ctx, 1, domain.UserConcurrencyOverride{Limit: 2}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-p.started:
	case <-time.After(3 * time.Second):
		t.Fatal("提高并发未即时启动就绪节点")
	}
	// 保持第一个任务仍在执行，确认第二个任务来自热更新而非首个完成。
	dto, err := s.RunStatus(userCtx, wf.Workflow.ID, runID)
	if err != nil || dto.States["a"].Status != "running" || dto.States["b"].Status != "running" {
		t.Fatal("热更新时任务状态异常", dto, err)
	}
	// 让执行引擎完成收尾后再清理临时持久化目录。
	t.Cleanup(func() {
		deadline := time.Now().Add(3 * time.Second)
		for time.Now().Before(deadline) {
			dto, err := s.RunStatus(userCtx, wf.Workflow.ID, runID)
			if err == nil && dto.Status == "done" {
				return
			}
			time.Sleep(time.Millisecond)
		}
		t.Error("运行未正常收尾")
	})
}
