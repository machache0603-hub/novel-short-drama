//go:build integration

package app

import (
	"backend/internal/config"
	"backend/internal/database"
	"backend/internal/pkg/ctxutil"
	"context"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestPostgresNodePortsRoundTrip(t *testing.T) {
	t.Chdir("../../..")
	cfg := config.Load()
	if cfg.DatabaseURL == "" {
		t.Skip("未配置测试数据库")
	}
	ctx := context.Background()
	pool, err := database.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var owner int64
	if err := pool.QueryRow(ctx, `SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1`).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	ctx = ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: owner})
	s := newTestService(t)
	s.repo = newPGRepository(pool, owner)
	s.withTx = database.NewTxManager(pool).WithTx
	detail, err := s.Create(ctx, "集成测试：命名接口")
	if err != nil {
		t.Fatal(err)
	}
	id := detail.Workflow.ID
	defer func() {
		if _, err := pool.Exec(ctx, "DELETE FROM workflows WHERE user_id = $1 AND wf_id = $2", owner, id); err != nil {
			t.Error(err)
		}
	}()
	nodes := []NodeDTO{
		{ID: "source", IO: true, Inputs: []PortDTO{}, Outputs: []PortDTO{{ID: "main", Name: "完整正文", Side: "right"}, {ID: "copy", Name: "正文副本", Side: "bottom"}}},
		{ID: "target", IO: true, Inputs: []PortDTO{{ID: "text", Name: "前一任务的输出", Side: "top"}}, Outputs: []PortDTO{}},
	}
	edges := []EdgeDTO{{From: "source", FromPort: "copy", To: "target", ToPort: "text"}}
	if err := s.Save(ctx, id, SaveReq{Name: "集成测试：命名接口", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	// 换一个仓储实例重新读，确保检查的是数据库中的端点与显式空数组。
	s.repo = newPGRepository(pool, owner)
	loaded, err := s.Get(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(loaded.Workflow.Nodes, nodes) || !reflect.DeepEqual(loaded.Workflow.Edges, edges) {
		t.Fatal("数据库保存后接口配置或连线端点发生变化")
	}
	nodes[0].Outputs[1].Side = "left"
	if err := s.Save(ctx, id, SaveReq{Name: "集成测试：修改连接点方向", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	loaded, err = s.Get(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(loaded.Workflow.Nodes, nodes) || !reflect.DeepEqual(loaded.Workflow.Edges, edges) {
		t.Fatal("修改连接点方向后已有连线被改变")
	}
}

// 显式 -tags integration 才连接根目录配置的数据库；仅新建并清理本测试的工作流。
func TestPostgresSplitArchive(t *testing.T) {
	t.Chdir("../../..")
	cfg := config.Load()
	if cfg.DatabaseURL == "" {
		t.Skip("未配置测试数据库")
	}
	ctx := context.Background()
	pool, err := database.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	var owner int64
	if err := pool.QueryRow(ctx, `SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1`).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	ctx = ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: owner})
	s := newTestService(t)
	s.repo = newPGRepository(pool, owner)
	s.withTx = database.NewTxManager(pool).WithTx
	detail, err := s.Create(ctx, "集成测试：历史拆分")
	if err != nil {
		t.Fatal(err)
	}
	id := detail.Workflow.ID
	defer func() {
		if id != "" {
			if _, err := pool.Exec(ctx, "DELETE FROM workflows WHERE user_id = $1 AND wf_id = $2", owner, id); err != nil {
				t.Error(err)
			}
		}
	}()
	full := strings.Repeat("正文不能丢失", 10000)
	if err := s.Save(ctx, id, SaveReq{Name: "集成测试", Nodes: []NodeDTO{{ID: "n", IO: true, Input: full}}, Edges: []EdgeDTO{}}); err != nil {
		t.Fatal(err)
	}
	rid, err := s.StartRun(ctx, id, "n", "single")
	if err != nil {
		t.Fatal(err)
	}
	// 集成环境的管理员 ID 不要求等于单元测试的默认 ID。
	var run RunDTO
	for i := 0; i < 1000; i++ {
		run, err = s.RunStatus(ctx, id, rid)
		if err != nil {
			t.Fatal(err)
		}
		if run.Status != "running" {
			break
		}
		select {
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-time.After(10 * time.Millisecond):
		}
	}
	if run.Status != "done" {
		t.Fatalf("运行未完成: %s", run.Status)
	}
	if err := s.Save(ctx, id, SaveReq{Name: "仅保存定义", Nodes: []NodeDTO{}, Edges: []EdgeDTO{}}); err != nil {
		t.Fatal(err)
	}
	var hasHistory bool
	var count int
	if err := pool.QueryRow(ctx, `SELECT data ? 'runs' OR data ? 'lastRun' FROM workflows WHERE user_id=$1 AND wf_id=$2`, owner, id).Scan(&hasHistory); err != nil {
		t.Fatal(err)
	}
	if hasHistory {
		t.Fatal("定义中仍然存在历史正文")
	}
	items, err := s.RunSummaries(ctx, id)
	if err != nil || len(items) != 1 || items[0].NodeCount != 1 {
		t.Fatalf("历史摘要错误: %+v %v", items, err)
	}
	preview, err := s.RunPreview(ctx, id, rid)
	if err != nil || !preview.States["n"].OutputTruncated {
		t.Fatalf("预览错误: %v", err)
	}
	outputs, err := s.RunOutputs(ctx, id, rid, []string{"n"})
	if err != nil || outputs["n"].Output != full {
		t.Fatalf("运行正文被覆盖: %v", err)
	}
	// 清空内存注册表后依然可以读取持久化正文。
	s.mu.Lock()
	delete(s.runs, rid)
	s.mu.Unlock()
	outputs, err = s.RunOutputs(ctx, id, rid, []string{"n"})
	if err != nil || outputs["n"].Output != full {
		t.Fatalf("持久化正文丢失: %v", err)
	}
	if _, err := pool.Exec(ctx, "DELETE FROM workflows WHERE user_id = $1 AND wf_id = $2", owner, id); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM workflow_runs WHERE run_id=$1`, rid).Scan(&count); err != nil || count != 0 {
		t.Fatalf("级联删除错误: %d %v", count, err)
	}
	// 已显式删除，避免 defer 把预期的 not found 当成清理失败。
	id = ""
}
