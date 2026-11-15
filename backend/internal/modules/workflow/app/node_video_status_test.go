package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

type noBroadVideoStatusReads struct {
	Repository
	nodeVideoStatusRepository
	fullReads int
}

func (r *noBroadVideoStatusReads) LoadTaskOverview(context.Context, string) (domain.NodeTaskOverview, error) {
	r.fullReads++
	return domain.NodeTaskOverview{}, errors.New("禁止全节点投影")
}

func (r *noBroadVideoStatusReads) ListIndependentRuns(context.Context, string) ([]RunDTO, error) {
	r.fullReads++
	return nil, errors.New("禁止全独立运行读取")
}

func (r *noBroadVideoStatusReads) Load(context.Context, string) (workflowFile, error) {
	r.fullReads++
	return workflowFile{}, errors.New("禁止整图读取")
}

func TestNodeVideoStatusFourChannelsOnlyReadsRequestedTasks(t *testing.T) {
	for _, channel := range []string{"DB1", "DB2", "DB3", "DB4"} {
		t.Run(channel, func(t *testing.T) {
			ctx := testWorkflowContext()
			var s *service
			var model string
			switch channel {
			case "DB1":
				s, _, _, _ = poolFixture(t, 1, 100)
				model = "browser:pool:seedance-2.0-fast"
			case "DB2":
				var device string
				s, _, _, device = browserFixture(t)
				model = "browser:" + device + ":seedance-2.0-fast"
			default:
				runtime := "electron"
				if channel == "DB4" {
					runtime = "chrome"
				}
				var device string
				s, _, _, device = canvasFixture(t, runtime)
				model = "canvas-protocol:" + device + ":seedance-2.0-fast"
			}
			wf, _ := independentVideoCanvas(t, s, ctx, model, 3)
			ids := map[string]string{}
			for _, node := range []string{"82", "83", "84"} {
				id, err := s.StartRun(ctx, wf, node, "single")
				if err != nil {
					t.Fatal(err)
				}
				ids[node] = id
			}
			all, err := s.VideoRuns(ctx, wf)
			if err != nil || len(all) != 3 {
				t.Fatal(all, err)
			}
			guard := &noBroadVideoStatusReads{Repository: s.repo, nodeVideoStatusRepository: s.repo.(nodeVideoStatusRepository)}
			s.repo = guard
			for range 3 {
				got, err := s.NodeVideoRuns(ctx, wf, []string{"83", "83", "deleted"})
				if err != nil || len(got) != 1 || got[0].ID != ids["83"] || len(got[0].States) != 1 {
					t.Fatal("状态串任务或丢失原编号", got, err)
				}
				for _, old := range all {
					if old.VideoNodeID == "83" && !reflect.DeepEqual(got[0].States["83"], old.States["83"]) {
						t.Fatal("限定读取改变了原进度/队号语义", got[0], old)
					}
				}
			}
			if err := s.otherVideoRunConflict(ctx, wf, "83", "api"); !errors.Is(err, ErrAlreadyRun) {
				t.Fatal("限定准入检查绕过互斥或回退全独立历史", err)
			}
			// 前置只读核对不等待执行器全局锁；commit仍在原锁内权威复核。
			var unlock func()
			var active func() (bool, error)
			if s.canvasVideos != nil {
				s.canvasAccount(1).mu.Lock()
				unlock = s.canvasAccount(1).mu.Unlock
				active = func() (bool, error) { return s.canvasActive(ctx, wf, "83") }
			} else {
				s.browserMu.Lock()
				unlock = s.browserMu.Unlock
				active = func() (bool, error) { return s.browserActive(ctx, wf, "83") }
			}
			check := make(chan error, 1)
			go func() {
				busy, err := active()
				if err == nil && !busy {
					err = errors.New("原待处理任务被丢弃")
				}
				check <- err
			}()
			select {
			case err := <-check:
				unlock()
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(time.Second):
				unlock()
				<-check
				t.Fatal("前置局部读取被执行器全局锁阻塞")
			}
			other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 999})
			if _, err := s.NodeVideoRuns(other, wf, []string{"83"}); !errors.Is(err, ErrNotFound) {
				t.Fatal("跨用户读取状态", err)
			}
			if guard.fullReads != 0 {
				t.Fatal("限定状态查询回退到全量读取", guard.fullReads)
			}
		})
	}
}

func statusBenchmarkService(b *testing.B, count int) (*service, context.Context, string, string, string) {
	b.Helper()
	root, connectorRoot := b.TempDir(), b.TempDir()
	repo, err := newFSRepository(root)
	if err != nil {
		b.Fatal(err)
	}
	models, _ := newModelRegistry(newFileUserModelStore(b.TempDir()), nil)
	videoModels, _ := newVideoModelRegistry(newFileUserVideoModelStore(b.TempDir()), nil)
	templates, _ := newFileTemplateStore(b.TempDir())
	s := newService(repo, models, videoModels, templates, nil, nil, nil, nil, slog.Default())
	s.canvasVideos = repository.NewCanvasVideoStore(connectorRoot, nil)
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "隔离状态读取基准")
	if err != nil {
		b.Fatal(err)
	}
	f, err := s.loadDefinition(ctx, detail.Workflow.ID)
	if err != nil {
		b.Fatal(err)
	}
	state := domain.CanvasVideoState{}
	for i := range count {
		node := NodeDTO{ID: fmt.Sprintf("node_%03d", i), Title: fmt.Sprint(i), Input: strings.Repeat("当前草稿", 256), Role: "work"}
		if i < 10 || i%5 == 0 {
			node.Role = roleVideo
		}
		for version := range 6 {
			id := fmt.Sprintf("rn_old_%d_%d", i, version)
			node.ResultHistory = append(node.ResultHistory, NodeResultDTO{ID: id + ":" + node.ID, RunID: id, CreatedAt: "2026-11-14T00:00:00Z", State: NodeRunDTO{Status: "done", GenerationID: id + ":" + node.ID, Output: "旧结果", VideoSnapshot: &VideoSnapshotDTO{Prompt: strings.Repeat("历史提示词", 256)}}})
			if node.Role == roleVideo {
				state.Jobs = append(state.Jobs, domain.CanvasVideoJob{ID: "cv_" + id, WorkflowID: f.Workflow.ID, NodeID: node.ID, Phase: "done", Published: true, Prompt: strings.Repeat("历史提示词", 256), Run: RunDTO{ID: "cv_" + id, Status: "done", VideoNodeID: node.ID, StartedAt: "2026-11-14T00:00:00Z", States: map[string]NodeRunDTO{node.ID: node.ResultHistory[len(node.ResultHistory)-1].State}}})
			}
		}
		if i < 10 {
			id := fmt.Sprintf("cv_active_%d", i)
			state.Jobs = append(state.Jobs, domain.CanvasVideoJob{ID: id, WorkflowID: f.Workflow.ID, NodeID: node.ID, Phase: "generating", Run: RunDTO{ID: id, VideoNodeID: node.ID, Status: "running", StartedAt: "2026-11-15T00:00:00Z", States: map[string]NodeRunDTO{node.ID: {Status: "running"}}}})
		}
		f.Workflow.Nodes = append(f.Workflow.Nodes, node)
	}
	if err := s.storeDefinition(ctx, f); err != nil {
		b.Fatal(err)
	}
	if err := s.canvasVideos.Save(ctx, 1, state); err != nil {
		b.Fatal(err)
	}
	return s, ctx, f.Workflow.ID, root, connectorRoot
}

// BenchmarkNodeVideoStatus 在同机固定1/10个目标，比较30/180/600个无关节点的旧、新读取。
func BenchmarkNodeVideoStatus(b *testing.B) {
	for _, count := range []int{30, 180, 600} {
		for _, active := range []int{1, 10} {
			for _, mode := range []string{"legacy", "requested"} {
				b.Run(fmt.Sprintf("nodes_%d/active_%d/%s", count, active, mode), func(b *testing.B) {
					s, ctx, wf, root, connectorRoot := statusBenchmarkService(b, count)
					// 新实例保证首次读取包含冷JSON加载；后续迭代才计为热读取。
					repo, err := newFSRepository(root)
					if err != nil {
						b.Fatal(err)
					}
					s.repo = repo
					s.canvasVideos = repository.NewCanvasVideoStore(connectorRoot, nil)
					ids := []string{}
					for i := range active {
						ids = append(ids, fmt.Sprintf("node_%03d", i))
					}
					read := func() ([]RunDTO, error) {
						if mode == "legacy" {
							return s.VideoRuns(ctx, wf)
						}
						return s.NodeVideoRuns(ctx, wf, ids)
					}
					started := time.Now()
					cold, err := read()
					coldDuration := time.Since(started)
					if err != nil {
						b.Fatal(err)
					}
					encoded, _ := json.Marshal(cold)
					info, _ := os.Stat(filepath.Join(connectorRoot, "1.json"))
					b.ReportAllocs()
					b.ResetTimer()
					for range b.N {
						if _, err = read(); err != nil {
							b.Fatal(err)
						}
					}
					b.StopTimer()
					b.ReportMetric(float64(coldDuration.Nanoseconds())/1e6, "cold-ms")
					b.ReportMetric(float64(len(encoded)), "response-B")
					b.ReportMetric(float64(info.Size()), "owner-file-B")
				})
			}
		}
	}
}
