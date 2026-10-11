package app

import (
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestRunUpdatesBoundedAndRetryable(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	u, _ := ctxutil.CurrentUser(ctx)
	r := &liveRun{id: "rn_large", wfID: "wf_large", ownerID: u.ID, status: "running", states: map[string]*NodeRunDTO{}, memory: []MemoryEntry{}}
	full := strings.Repeat("中文正文", 10000)
	for i := range 1000 {
		id := fmt.Sprintf("n%d", i)
		r.states[id] = &NodeRunDTO{Status: "done", Output: full}
		r.touch(id)
	}
	r.log("info", "开始")
	s.runs[r.id] = r
	first, err := s.RunUpdates(ctx, r.wfID, r.id, 0, 0)
	if err != nil || !first.Reset || len(first.States) != 1000 {
		t.Fatalf("首次快照错误: %v", err)
	}
	if !first.States["n0"].OutputTruncated || first.States["n0"].Output == full {
		t.Fatal("轮询不应携带完整正文")
	}
	encoded, _ := json.Marshal(first)
	if len(encoded) > 2<<20 {
		t.Fatalf("千节点摘要过大: %d", len(encoded))
	}
	unchanged, err := s.RunUpdates(ctx, r.wfID, r.id, first.Version, first.LogOffset)
	if err != nil || len(unchanged.States) != 0 || len(unchanged.Logs) != 0 {
		t.Fatalf("未变化时应返回空增量: %v", err)
	}
	idle, _ := json.Marshal(unchanged)
	if len(idle) > 200 {
		t.Fatalf("空增量过大: %d", len(idle))
	}
	r.mu.Lock()
	r.states["n5"].Status = "failed"
	r.touch("n5")
	r.log("error", "失败")
	r.mu.Unlock()
	update, _ := s.RunUpdates(ctx, r.wfID, r.id, first.Version, first.LogOffset)
	retry, _ := s.RunUpdates(ctx, r.wfID, r.id, first.Version, first.LogOffset)
	a, _ := json.Marshal(update)
	b, _ := json.Marshal(retry)
	if string(a) != string(b) || len(update.States) != 1 || len(update.Logs) != 1 {
		t.Fatal("增量应可幂等重试，只携带变更节点与新增日志")
	}
	reset, _ := s.RunUpdates(ctx, r.wfID, r.id, update.Version+99, 999)
	if !reset.Reset || len(reset.States) != 1000 {
		t.Fatal("无效游标必须完整重置")
	}
	if _, err := s.RunUpdates(ctx, r.wfID, r.id, 0, -1); err == nil {
		t.Fatal("负日志游标必须拒绝")
	}
	outputs, err := s.RunOutputs(ctx, r.wfID, r.id, []string{"n0"})
	if err != nil || len(outputs) != 1 || outputs["n0"].Output != full {
		t.Fatal("按需正文不能截断")
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: u.ID + 1})
	if _, err := s.RunUpdates(other, r.wfID, r.id, 0, 0); !errors.Is(err, ErrRunNotFound) {
		t.Fatal("增量接口必须隔离用户")
	}
	if _, err := s.RunOutputs(other, r.wfID, r.id, []string{"n0"}); err == nil {
		t.Fatal("正文接口必须隔离用户")
	}
	t.Logf("1000 节点：首次摘要 %d 字节，空增量 %d 字节，单次正文 %d 字节", len(encoded), len(idle), len(full))
}

func TestExecutionSlotsLimitAndCancel(t *testing.T) {
	slots := newExecutionSlots(RunLimitsDTO{PerUser: 3, PerProvider: 2})
	var active, peak atomic.Int32
	var wg sync.WaitGroup
	for range 40 {
		wg.Go(func() {
			release, err := slots.acquire(context.Background(), 1, "https://provider.test")
			if err != nil {
				t.Error(err)
				return
			}
			n := active.Add(1)
			for old := peak.Load(); n > old && !peak.CompareAndSwap(old, n); old = peak.Load() {
			}
			time.Sleep(time.Millisecond)
			active.Add(-1)
			release()
		})
	}
	wg.Wait()
	if peak.Load() > 2 || peak.Load() < 1 {
		t.Fatalf("服务商并发越界: %d", peak.Load())
	}
	release1, _ := slots.acquire(context.Background(), 1, "provider")
	release2, _ := slots.acquire(context.Background(), 2, "provider")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := slots.acquire(ctx, 3, "provider"); !errors.Is(err, context.Canceled) {
		t.Fatal("等待额度时停止应立即退出")
	}
	release1()
	release2()
	users, providers := slots.ActiveCounts()
	if users != 0 || providers != 0 {
		t.Fatal("空闲额度记录必须回收")
	}
	if providerOrigin("https://Example.com/v1") != providerOrigin("https://example.com/v2") {
		t.Fatal("不同模型路径应共用同一服务商额度")
	}
}

func TestLegacyArchiveAndDefinitionSave(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	repo := s.repo.(*fsRepository)
	detail, err := s.Create(ctx, "迁移测试")
	if err != nil {
		t.Fatal(err)
	}
	id := detail.Workflow.ID
	full := strings.Repeat("不能丢失的历史正文", 2000)
	run := RunDTO{ID: "rn_legacy", Status: "done", States: map[string]NodeRunDTO{"n": {Status: "done", Output: full}}}
	f := workflowFile{OwnerID: repo.OwnerID(ctx), Workflow: detail.Workflow, LastRun: &run, Runs: []RunDTO{run}}
	if err := writeJSONAtomic(repo.Path(ctx, id), f); err != nil {
		t.Fatal(err)
	}
	if err := s.Save(ctx, id, SaveReq{Name: "修改名字", Nodes: []NodeDTO{}, Edges: []EdgeDTO{}}); err != nil {
		t.Fatal(err)
	}
	definition, _ := os.ReadFile(repo.Path(ctx, id))
	if strings.Contains(string(definition), full) || strings.Contains(string(definition), "\"lastRun\":") {
		t.Fatal("定义仍夹带运行正文")
	}
	before, _ := os.ReadFile(filepath.Join(repo.RunDir(ctx, id), run.ID+".json"))
	if err := s.Save(ctx, id, SaveReq{Name: "再次修改", Nodes: []NodeDTO{}, Edges: []EdgeDTO{}}); err != nil {
		t.Fatal(err)
	}
	after, _ := os.ReadFile(filepath.Join(repo.RunDir(ctx, id), run.ID+".json"))
	if string(before) != string(after) {
		t.Fatal("保存定义不应改写历史")
	}
	preview, err := s.GetPreview(ctx, id)
	if err != nil || !preview.LastRun.States["n"].OutputTruncated {
		t.Fatalf("迁移后详情预览错误: %v", err)
	}
	outputs, err := s.RunOutputs(ctx, id, run.ID, []string{"n"})
	if err != nil || outputs["n"].Output != full {
		t.Fatalf("迁移后历史丢失: %v", err)
	}
	for i := range 12 {
		f, err := repo.Load(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		r := RunDTO{ID: fmt.Sprintf("rn_%d", i), Status: "done", StartedAt: "2026-09-05T00:00:00Z", States: map[string]NodeRunDTO{}}
		f.LastRun = &r
		f.Runs = append([]RunDTO{r}, f.Runs...)
		if err := repo.Store(ctx, f); err != nil {
			t.Fatal(err)
		}
	}
	loaded, err := repo.Load(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	entries, _ := os.ReadDir(repo.RunDir(ctx, id))
	if len(loaded.Runs) != 10 || len(entries) != 10 || loaded.LastRun.ID != "rn_11" {
		t.Fatal("十条保留窗口或最新运行指针错误")
	}
}

func TestThousandNodeReadyQueue(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	detail, _ := s.Create(ctx, "千节点调度")
	nodes := make([]NodeDTO, 1000)
	edges := make([]EdgeDTO, 999)
	for i := range nodes {
		nodes[i] = NodeDTO{ID: fmt.Sprintf("n%d", i), IO: true}
		if i > 0 {
			edges[999-i] = EdgeDTO{From: fmt.Sprintf("n%d", i-1), To: nodes[i].ID}
		}
	}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "千节点调度", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	r := runToEnd(t, s, detail.Workflow.ID)
	if r.Status != "done" || len(r.States) != 1000 {
		t.Fatalf("千节点反序连线调度失败: %s", r.Status)
	}
}
