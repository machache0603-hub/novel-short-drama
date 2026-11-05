package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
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

func concurrencyAdminContext() context.Context {
	return ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
}

func configureTestConcurrency(t *testing.T, s *service) {
	t.Helper()
	limits, _ := s.slots.Snapshot()
	s.concurrencyDefaults = ConcurrencySettingsDTO{PerUser: limits.PerUser, PerProvider: limits.PerProvider}
	s.concurrencyStore = &repository.ConcurrencyStore{Path: filepath.Join(t.TempDir(), "concurrency-settings.json")}
}

func TestConcurrencyAdminHTTP(t *testing.T) {
	s := newTestService(t)
	configureTestConcurrency(t, s)
	m := &Module{svc: s}
	mux := http.NewServeMux()
	m.registerConcurrencyAdminRoutes(mux)
	for _, tc := range []struct {
		name, method, body string
		ctx                context.Context
		status             int
	}{
		{"未登录读取", "GET", "", context.Background(), 401},
		{"未登录修改", "PUT", "{}", context.Background(), 401},
		{"普通用户读取", "GET", "", testWorkflowContext(), 403},
		{"普通用户修改", "PUT", `{"perUser":1,"perProvider":1}`, testWorkflowContext(), 403},
		{"管理员读取", "GET", "", concurrencyAdminContext(), 200},
		{"小于下限", "PUT", `{"perUser":0,"perProvider":4}`, concurrencyAdminContext(), 400},
		{"超过上限", "PUT", `{"perUser":8,"perProvider":65}`, concurrencyAdminContext(), 400},
		{"小数", "PUT", `{"perUser":1.5,"perProvider":4}`, concurrencyAdminContext(), 400},
		{"缺字段", "PUT", `{"perUser":8}`, concurrencyAdminContext(), 400},
		{"负版本号", "PUT", `{"perUser":8,"perProvider":4,"revision":-1}`, concurrencyAdminContext(), 400},
		{"未知字段", "PUT", `{"perUser":8,"perProvider":4,"other":1}`, concurrencyAdminContext(), 400},
		{"额外对象", "PUT", `{"perUser":8,"perProvider":4} {}`, concurrencyAdminContext(), 400},
		{"过大请求", "PUT", strings.Repeat(" ", 4096) + `{}`, concurrencyAdminContext(), 400},
		{"有效保存", "PUT", `{"perUser":3,"perProvider":2,"revision":0}`, concurrencyAdminContext(), 200},
		{"旧版本保存", "PUT", `{"perUser":1,"perProvider":1,"revision":0}`, concurrencyAdminContext(), 409},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, "/api/admin/workflow-concurrency", strings.NewReader(tc.body)).WithContext(tc.ctx)
			res := httptest.NewRecorder()
			mux.ServeHTTP(res, req)
			if res.Code != tc.status {
				t.Fatalf("HTTP %d，期望 %d: %s", res.Code, tc.status, res.Body.String())
			}
			if tc.name == "有效保存" {
				var body struct {
					Data ConcurrencySettingsDTO `json:"data"`
				}
				if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
					t.Fatal(err)
				}
				if body.Data != (ConcurrencySettingsDTO{PerUser: 3, PerProvider: 2, Revision: 1}) {
					t.Fatal("未返回生效配置", body.Data)
				}
			}
		})
	}
	limits, _ := s.slots.Snapshot()
	if limits != (RunLimitsDTO{PerUser: 3, PerProvider: 2}) {
		t.Fatal("最新配置未生效或被旧请求覆盖", limits)
	}
}

func TestConcurrencyDefaultsAndRestart(t *testing.T) {
	root := t.TempDir()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	start := func(limits RunLimitsDTO) *Module {
		t.Helper()
		m, err := New(root, nil, nil, nil, logger, nil, nil, nil, nil, limits)
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
	ctx := concurrencyAdminContext()
	first := start(RunLimitsDTO{PerUser: 7, PerProvider: 3})
	settings, err := first.svc.ConcurrencySettings(ctx)
	if err != nil || settings != (ConcurrencySettingsDTO{PerUser: 7, PerProvider: 3}) {
		t.Fatal("未采用环境默认值", settings, err)
	}
	settings.PerUser, settings.PerProvider = 2, 1
	saved, err := first.svc.UpdateConcurrencySettings(ctx, settings)
	if err != nil {
		t.Fatal(err)
	}
	second := start(RunLimitsDTO{PerUser: 9, PerProvider: 8})
	loaded, err := second.svc.ConcurrencySettings(ctx)
	if err != nil || loaded != saved {
		t.Fatal("重启后未优先采用已保存设置", loaded, err)
	}
	limits, _ := second.svc.slots.Snapshot()
	if limits != (RunLimitsDTO{PerUser: 2, PerProvider: 1}) {
		t.Fatal("读取设置但未应用运行上限", limits)
	}
	loaded.PerUser = 4
	if _, err := second.svc.UpdateConcurrencySettings(ctx, loaded); err != nil {
		t.Fatal(err)
	}
	if _, err := first.svc.UpdateConcurrencySettings(ctx, saved); !errors.Is(err, domain.ErrConcurrencyConflict) {
		t.Fatal("旧页面不应覆盖新配置", err)
	}
	refreshed, err := first.svc.ConcurrencySettings(ctx)
	if err != nil || refreshed.PerUser != 4 || refreshed.Revision != 2 {
		t.Fatal("重新加载未同步最新设置", refreshed, err)
	}
}

type failedConcurrencyStore struct{ err error }

func (s failedConcurrencyStore) Load(context.Context) (*ConcurrencySettingsDTO, error) {
	return nil, s.err
}
func (s failedConcurrencyStore) Save(context.Context, ConcurrencySettingsDTO) (ConcurrencySettingsDTO, error) {
	return ConcurrencySettingsDTO{}, s.err
}

func TestConcurrencyWriteFailureKeepsLiveLimit(t *testing.T) {
	s := newTestService(t)
	wantErr := errors.New("disk full")
	s.concurrencyStore = failedConcurrencyStore{err: wantErr}
	before, changed := s.slots.Snapshot()
	if _, err := s.UpdateConcurrencySettings(concurrencyAdminContext(), ConcurrencySettingsDTO{PerUser: 1, PerProvider: 1}); !errors.Is(err, wantErr) {
		t.Fatal(err)
	}
	if _, err := s.ConcurrencySettings(concurrencyAdminContext()); !errors.Is(err, wantErr) {
		t.Fatal(err)
	}
	after, _ := s.slots.Snapshot()
	if before != after {
		t.Fatal("保存失败却修改了运行上限")
	}
	select {
	case <-changed:
		t.Fatal("保存失败却唤醒了队列")
	default:
	}
}

type concurrencyBlockingProvider struct {
	started chan struct{}
	finish  chan struct{}
}

func (p concurrencyBlockingProvider) Name() string { return "concurrency-test" }
func (p concurrencyBlockingProvider) Generate(ctx context.Context, _, _ string) (string, int, error) {
	p.started <- struct{}{}
	select {
	case <-p.finish:
		return "done", 1, nil
	case <-ctx.Done():
		return "", 0, ctx.Err()
	}
}

func TestConcurrencyUpdateStartsQueuedNodesInActiveRun(t *testing.T) {
	p := concurrencyBlockingProvider{started: make(chan struct{}, 2), finish: make(chan struct{})}
	s := newTestServiceWith(t, p)
	configureTestConcurrency(t, s)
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
	saved.PerUser = 2
	if _, err := s.UpdateConcurrencySettings(ctx, saved); err != nil {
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
