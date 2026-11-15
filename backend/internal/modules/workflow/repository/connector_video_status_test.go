package repository

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"backend/internal/modules/workflow/domain"
)

func connectorCanvasStatusFixture() domain.CanvasVideoState {
	state := domain.CanvasVideoState{Jobs: []domain.CanvasVideoJob{{ID: "cv_target", WorkflowID: "wf", NodeID: "target", Phase: "generating", Prompt: "不进入状态索引的原提示词", WriteGrants: map[string]bool{"exec": true}, Run: domain.RunDTO{ID: "cv_target", VideoNodeID: "target", Status: "running", StartedAt: "2026-11-15T00:00:00Z", States: map[string]domain.NodeRunDTO{"target": {Status: "running"}, "unrelated": {Output: "不应读取的正文"}}}}}}
	for i := range 80 {
		state.Jobs = append(state.Jobs, domain.CanvasVideoJob{ID: fmt.Sprintf("cv_old_%d", i), WorkflowID: "other", NodeID: "history", Phase: "done", Published: true, Prompt: strings.Repeat("历史大提示词", 2048), Run: domain.RunDTO{ID: fmt.Sprintf("cv_old_%d", i), Status: "done", StartedAt: "2026-11-14T00:00:00Z", States: map[string]domain.NodeRunDTO{"history": {Status: "done"}}}})
	}
	return state
}

func TestConnectorCanvasStatusCacheIsScopedImmutableAndInvalidates(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	store := NewCanvasVideoStore(root, nil)
	state := connectorCanvasStatusFixture()
	if err := store.Save(ctx, 1, state); err != nil {
		t.Fatal(err)
	}
	info, _ := os.Stat(filepath.Join(root, "1.json"))
	if store.status.entries[1].bytes >= info.Size()/10 {
		t.Fatal("状态索引保留了无关历史输入")
	}
	for range 3 {
		jobs, err := store.LoadNodeStatus(ctx, 1, "wf", []string{"target"})
		if err != nil || len(jobs) != 1 || len(jobs[0].Run.States) != 1 || jobs[0].Run.States["target"].Error != "" || jobs[0].Prompt != "" || len(jobs[0].WriteGrants) != 0 {
			t.Fatal(jobs, err)
		}
		jobs[0].Run.States["target"] = domain.NodeRunDTO{Error: "调用者修改"}
	}
	if store.status.builds != 0 {
		t.Fatal("保存成功后的热读取仍解析owner JSON", store.status.builds)
	}
	state.Jobs[0].Run.States["target"] = domain.NodeRunDTO{Error: "原对象随后修改"}
	jobs, _ := store.LoadNodeStatus(ctx, 1, "wf", []string{"target"})
	if jobs[0].Run.States["target"].Error != "" {
		t.Fatal("缓存借用了可变业务对象")
	}
	state.Jobs[0].Phase = "failed"
	state.Jobs[0].Published = true
	if err := writeJSONAtomic(filepath.Join(root, "1.json"), state); err != nil {
		t.Fatal(err)
	}
	jobs, err := store.LoadNodeStatus(ctx, 1, "wf", []string{"target"})
	if err != nil || len(jobs) != 1 || jobs[0].Phase != "failed" || store.status.builds != 1 {
		t.Fatal("外部替换未使索引失效", jobs, err, store.status.builds)
	}
	if err := os.WriteFile(filepath.Join(root, "1.json"), []byte("invalid"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = store.LoadNodeStatus(ctx, 1, "wf", []string{"target"}); err == nil {
		t.Fatal("损坏后仍返回旧缓存")
	}
}

func TestConnectorBrowserStatusKeepsQueueScalarsAndOwnerIsolation(t *testing.T) {
	ctx := context.Background()
	store := NewBrowserVideoStore(t.TempDir(), nil)
	state := domain.BrowserVideoState{Pool: &domain.BrowserPoolSettings{Enabled: true}, Devices: []domain.BrowserVideoDevice{{ID: "device", TokenHash: "private-token-hash", CanvasCache: domain.BrowserVideoCanvasCache{URL: "private-canvas-url"}}}, Jobs: []domain.BrowserVideoJob{
		{ID: "br_foreign", Pool: true, OwnerID: 2, WorkflowID: "foreign", NodeID: "target", Phase: "queued", Run: domain.RunDTO{ID: "br_foreign", Status: "running", States: map[string]domain.NodeRunDTO{"target": {Output: "foreign"}}}},
		{ID: "br_target", Pool: true, OwnerID: 1, WorkflowID: "wf", NodeID: "target", Phase: "queued", Prompt: "原提示词", Run: domain.RunDTO{ID: "br_target", Status: "running", States: map[string]domain.NodeRunDTO{"target": {Status: "queued"}}}},
	}}
	if err := store.Save(ctx, 0, state); err != nil {
		t.Fatal(err)
	}
	view, err := store.LoadNodeStatus(ctx, 0, 1, "wf", []string{"target"})
	if err != nil || len(view.Jobs) != 2 || view.Jobs[0].ID != "br_foreign" || view.Jobs[0].Run.ID != "" || view.Jobs[1].Run.ID != "br_target" || view.Devices[0].TokenHash != "" || view.Devices[0].CanvasCache.URL != "" {
		t.Fatal(view, err)
	}
	view.Jobs[1].Run.States["target"] = domain.NodeRunDTO{Error: "changed"}
	again, _ := store.LoadNodeStatus(ctx, 0, 1, "wf", []string{"target"})
	if again.Jobs[1].Run.States["target"].Error != "" {
		t.Fatal("查询污染了原任务")
	}
	if store.status.builds != 0 {
		t.Fatal("热读取重建了全状态")
	}
}

func TestConnectorStatusCacheIsBounded(t *testing.T) {
	cache := &connectorStatusCache{}
	for i := range 30 {
		cache.putLocked(int64(i), &connectorStatusEntry{bytes: connectorStatusCacheBytes/3 + 1})
	}
	if cache.bytes > connectorStatusCacheBytes || len(cache.entries) > connectorStatusCacheOwners {
		t.Fatal(cache.bytes, len(cache.entries))
	}
}

func TestConnectorStatusConcurrentSaveAndReadNeverSharesMutableObjects(t *testing.T) {
	ctx := context.Background()
	store := NewCanvasVideoStore(t.TempDir(), nil)
	state := connectorCanvasStatusFixture()
	if err := store.Save(ctx, 1, state); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	failures := make(chan error, 5)
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := range 20 {
			state.Jobs[0].Run.States["target"] = domain.NodeRunDTO{Status: "running", Error: fmt.Sprint(i)}
			if err := store.Save(ctx, 1, state); err != nil {
				failures <- err
				return
			}
		}
	}()
	for range 3 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 30 {
				jobs, err := store.LoadNodeStatus(ctx, 1, "wf", []string{"target"})
				if err != nil {
					failures <- err
					return
				}
				if len(jobs) != 1 || jobs[0].Run.States["target"].Error == "caller" {
					failures <- fmt.Errorf("状态归属变化或借出了可变对象")
					return
				}
				jobs[0].Run.States["target"] = domain.NodeRunDTO{Error: "caller"}
			}
		}()
	}
	wg.Wait()
	close(failures)
	for err := range failures {
		t.Error(err)
	}
}

func TestConnectorStatusPostgresVersionInvalidatesWithoutPayloadWarmRead(t *testing.T) {
	r, ctx := nodeTestPG(t)
	for _, migration := range []string{"0038_workflow_browser_video.up.sql", "0039_workflow_browser_pools.up.sql", "0041_workflow_canvas_video.up.sql"} {
		// 仅向nodeTestPG独立schema执行既有迁移，不建立或修改生产结构。
		data, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "migrations", migration))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := r.pool.Exec(ctx, string(data)); err != nil {
			t.Fatal(err)
		}
	}
	canvas := NewCanvasVideoStore(t.TempDir(), r.pool)
	if err := canvas.Save(ctx, 1, connectorCanvasStatusFixture()); err != nil {
		t.Fatal(err)
	}
	jobs, err := canvas.LoadNodeStatus(ctx, 1, "wf", []string{"target"})
	if err != nil || len(jobs) != 1 || canvas.status.builds != 0 {
		t.Fatal(jobs, err)
	}
	if _, err = r.pool.Exec(ctx, `UPDATE workflow_canvas_video SET payload=jsonb_set(payload,'{jobs,0,phase}','"review"'::jsonb) WHERE user_id=1`); err != nil {
		t.Fatal(err)
	}
	jobs, err = canvas.LoadNodeStatus(ctx, 1, "wf", []string{"target"})
	if err != nil || len(jobs) != 1 || jobs[0].Phase != "review" || canvas.status.builds != 1 {
		t.Fatal("数据库版本变化未失效", jobs, err, canvas.status.builds)
	}
	browser := NewBrowserVideoStore(t.TempDir(), r.pool)
	if err := browser.Save(ctx, 0, domain.BrowserVideoState{Jobs: []domain.BrowserVideoJob{{ID: "br", WorkflowID: "wf", NodeID: "target", OwnerID: 1, Pool: true, Phase: "queued", Run: domain.RunDTO{ID: "br", States: map[string]domain.NodeRunDTO{"target": {Status: "queued"}}}}}}); err != nil {
		t.Fatal(err)
	}
	view, err := browser.LoadNodeStatus(ctx, 0, 1, "wf", []string{"target"})
	if err != nil || len(view.Jobs) != 1 || browser.status.builds != 0 {
		t.Fatal(view, err)
	}
}
