package app

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"testing"

	"backend/internal/modules/workflow/domain"
	workflowhttp "backend/internal/modules/workflow/http"
	"backend/internal/pkg/ctxutil"
)

func TestResolveNodeVideoSubmissionMissingIsReadOnlyUntilExplicitClose(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, ctx, _, device := canvasFixture(t, runtime)
			wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
			repo := s.repo.(nodeSubmissionRepository)
			id := "missing_original_1234567890"
			req := nodeSubmissionRequest(t, s, ctx, wf, "82", id)
			before, err := repo.LoadNodeDraft(ctx, wf, "82")
			if err != nil {
				t.Fatal(err)
			}
			mux := http.NewServeMux()
			workflowhttp.NewHandler(s).RegisterRoutes(mux)
			path := "/api/workflows/" + wf + "/nodes/82/video-submissions/" + id
			for range 3 {
				response, envelope := callNodeSubmissionHTTP(t, mux, ctx, http.MethodGet, path, nil)
				if response.Code != http.StatusNotFound || envelope.Code != 60051 {
					t.Fatal("缺失编号读取不再返回精确未找到", response.Code, response.Body.String())
				}
			}
			if _, err := repo.LoadNodeSubmission(ctx, wf, id); !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
				t.Fatal("GET 写入了记录", err)
			}
			response, envelope := callNodeSubmissionHTTP(t, mux, ctx, http.MethodPost, path+"/resolve", nil)
			var value domain.NodeVideoSubmissionResolutionDTO
			if err := json.Unmarshal(envelope.Data, &value); err != nil || response.Code != 200 || !value.Closed || value.Submission.SubmissionID != id || value.Submission.Status != "failed" || value.Submission.RunID != "" || value.Submission.Message == "" {
				t.Fatal("未返回持久封存确认", response.Code, response.Body.String(), err)
			}
			closed, err := repo.LoadNodeSubmission(ctx, wf, id)
			if err != nil || !closedMissingNodeVideoSubmission(closed) || closed.RunID != "" || closed.Channel != "" || closed.Snapshot != nil || closed.Kind != "" {
				t.Fatal("封存记录伪造了生成身份", closed, err)
			}
			if raw, err := hex.DecodeString(closed.PayloadHash); err != nil || len(raw) != 32 || len(closed.PayloadHash) != 64 {
				t.Fatal("无效封存摘要", closed.PayloadHash, err)
			}
			for _, phase := range []string{"pending", "accepted", "unknown"} {
				changed := closed
				changed.Phase, changed.DispatchIntent = phase, true
				if err := repo.StoreNodeSubmission(ctx, wf, changed); !errors.Is(err, domain.ErrNodeSubmissionConflict) {
					t.Fatal("存储层允许封存记录重新进入派发", phase, err)
				}
			}
			for range 3 {
				repeat, err := s.ResolveNodeVideoSubmission(ctx, wf, "82", id)
				if err != nil || !reflect.DeepEqual(repeat, value) {
					t.Fatal("重复封存不幂等", repeat, err)
				}
			}
			// 迟到请求即使带着旧版本或改过的正文，也不能再创建原编号的任务。
			req.Node.Input = "网络晚到的旧发送"
			req.BaseRevision = "stale"
			late, err := s.SubmitNodeVideo(ctx, wf, "82", req)
			if err != nil || late.Status != "failed" || late.RunID != "" || late.SubmissionID != id {
				t.Fatal("迟到 POST 未按墓碑拒绝", late, err)
			}
			after, err := repo.LoadNodeSubmission(ctx, wf, id)
			if err != nil || !reflect.DeepEqual(closed, after) {
				t.Fatal("迟到请求覆盖封存记录", after, err)
			}
			node, err := repo.LoadNodeDraft(ctx, wf, "82")
			if err != nil || !reflect.DeepEqual(before, node) {
				t.Fatal("封存改写草稿或检查点", node, err)
			}
			jobs, err := s.canvasVideos.Load(ctx, 1)
			if err != nil || len(jobs.Jobs) != 0 {
				t.Fatal("封存或迟到请求派发了任务", jobs, err)
			}
			fresh := nodeSubmissionRequest(t, s, ctx, wf, "82", "fresh_after_close_1234567890")
			accepted, err := s.SubmitNodeVideo(ctx, wf, "82", fresh)
			if err != nil || accepted.Status != "accepted" || accepted.RunID == "" {
				t.Fatal("封存错误阻止显式新编号", accepted, err)
			}
		})
	}
}

func resolveSubmissionEvidence(id, phase string, dispatch bool) domain.NodeSubmissionRecord {
	return domain.NodeSubmissionRecord{SubmissionID: id, NodeID: "82", PayloadHash: strings.Repeat("b", 64), RunID: "cv_original_evidence", Channel: "canvas", Phase: phase, DispatchIntent: dispatch, CreatedAt: nowStr(), UpdatedAt: nowStr(), ErrorMessage: "原有公开提示"}
}

func TestResolveNodeVideoSubmissionExistingEvidenceRemainsOpen(t *testing.T) {
	for _, test := range []struct {
		name, phase, projected string
		dispatch, active       bool
	}{
		{"pending-active", "pending", "pending", false, true},
		{"pending-interrupted", "pending", "failed", false, false},
		{"pending-dispatched", "pending", "unknown", true, false},
		{"unknown", "unknown", "unknown", true, false},
		{"accepted", "accepted", "accepted", true, false},
		{"ordinary-failed", "failed", "failed", false, false},
		{"failed-dispatched", "failed", "failed", true, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			s, ctx, _, device := canvasFixture(t, "electron")
			wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
			repo := s.repo.(nodeSubmissionRepository)
			record := resolveSubmissionEvidence("existing_evidence_1234567890", test.phase, test.dispatch)
			if test.name == "failed-dispatched" {
				record.ErrorCode = domain.NodeVideoSubmissionClosedMissingCode
			}
			if err := repo.StoreNodeSubmission(ctx, wf, record); err != nil {
				t.Fatal(err)
			}
			if test.active {
				s.nodeSubmissionActive.Store(nodeSubmissionKey(1, wf, "82"), record.SubmissionID)
			}
			value, err := s.ResolveNodeVideoSubmission(ctx, wf, "82", record.SubmissionID)
			if err != nil || value.Closed || value.Submission.Status != test.projected || value.Submission.SubmissionID != record.SubmissionID {
				t.Fatal("真实受理证据被封存", value, err)
			}
			after, err := repo.LoadNodeSubmission(ctx, wf, record.SubmissionID)
			if err != nil || !reflect.DeepEqual(record, after) {
				t.Fatal("核对改写原证据", after, err)
			}
		})
	}
}

func TestResolveNodeVideoSubmissionPreservesOriginalCheckpointAndPermits(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 2)
	id := "checkpoint_original_1234567890"
	accepted, err := s.SubmitNodeVideo(ctx, wf, "82", nodeSubmissionRequest(t, s, ctx, wf, "82", id))
	if err != nil || accepted.Status != "accepted" {
		t.Fatal(accepted, err)
	}
	// 只使用本机协议夹具登记许可和检查点，不访问页面或上游。
	cp := canvasAccepted(t, s, ctx, token, accepted.RunID)
	before, err := s.canvasVideos.Load(ctx, 1)
	if err != nil || before.Jobs[0].Checkpoint == nil || !reflect.DeepEqual(before.Jobs[0].Checkpoint, cp) {
		t.Fatal("未建立原检查点夹具", before, err)
	}
	if value, err := s.ResolveNodeVideoSubmission(ctx, wf, "82", id); err != nil || value.Closed || value.Submission.RunID != accepted.RunID {
		t.Fatal("已受理任务被封存", value, err)
	}
	if value, err := s.ResolveNodeVideoSubmission(ctx, wf, "82", "checkpoint_missing_1234567890"); err == nil || value.Closed {
		t.Fatal("原生成期间可封存本节点缺失编号", value, err)
	}
	if value, err := s.ResolveNodeVideoSubmission(ctx, wf, "83", "unrelated_missing_1234567890"); err != nil || !value.Closed {
		t.Fatal("无关节点生成阻止安全封存", value, err)
	}
	after, err := s.canvasVideos.Load(ctx, 1)
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Fatal("原会话、许可或检查点被改写", after, err)
	}
}

func TestResolveNodeVideoSubmissionRejectsRelatedAdmission(t *testing.T) {
	for _, kind := range []string{"active-video", "active-image", "pending-video", "pending-image", "persisted-api", "canvas"} {
		t.Run(kind, func(t *testing.T) {
			s, ctx, _, device := canvasFixture(t, "electron")
			wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
			repo := s.repo.(nodeSubmissionRepository)
			switch kind {
			case "active-video":
				s.nodeSubmissionActive.Store(nodeSubmissionKey(1, wf, "82"), "other_pending_request")
			case "active-image":
				s.imageJobs.Store(imageJobKey{userID: 1, workflowID: wf, nodeID: "82"}, "img_other")
			case "pending-video":
				if err := repo.StoreNodeSubmission(ctx, wf, resolveSubmissionEvidence("other_pending_1234567890", "unknown", true)); err != nil {
					t.Fatal(err)
				}
			case "pending-image":
				record := resolveSubmissionEvidence("other_image_1234567890", "unknown", true)
				record.Kind, record.RunID, record.Channel = domain.NodeSubmissionKindImage, "img_original", "image"
				if err := s.repo.(nodeImageRepository).StoreNodeImageSubmission(ctx, wf, record); err != nil {
					t.Fatal(err)
				}
			case "persisted-api":
				run := RunDTO{ID: "rn_original_pending", VideoNodeID: "82", Status: "running", States: map[string]NodeRunDTO{"82": {Status: "queued"}}}
				if err := s.repo.(independentRunRepository).StoreIndependentRun(ctx, wf, run); err != nil {
					t.Fatal(err)
				}
			case "canvas":
				value, err := s.SubmitNodeVideo(ctx, wf, "82", nodeSubmissionRequest(t, s, ctx, wf, "82", "accepted_other_1234567890"))
				if err != nil || value.Status != "accepted" {
					t.Fatal(value, err)
				}
			}
			before, err := s.canvasVideos.Load(ctx, 1)
			if err != nil {
				t.Fatal(err)
			}
			value, err := s.ResolveNodeVideoSubmission(ctx, wf, "82", "missing_blocked_1234567890")
			if err == nil || value.Closed {
				t.Fatal("相关在途任务没有阻止封存", value, err)
			}
			if _, err := repo.LoadNodeSubmission(ctx, wf, "missing_blocked_1234567890"); !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
				t.Fatal("拒绝后留下封存记录", err)
			}
			after, err := s.canvasVideos.Load(ctx, 1)
			if err != nil || !reflect.DeepEqual(before, after) {
				t.Fatal("封存检查改写原任务", after, err)
			}
		})
	}
}

func TestResolveNodeVideoSubmissionScopePermissionsAndNamespace(t *testing.T) {
	for _, kind := range []string{"read-only", "unauthorized", "foreign-owner", "missing-node", "image-node", "display-only", "preview"} {
		t.Run(kind, func(t *testing.T) {
			s, ctx, _, device := canvasFixture(t, "electron")
			wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
			requestCtx, nodeID := ctx, "82"
			switch kind {
			case "read-only":
				requestCtx = ctxutil.WithReadOnly(ctx, true)
			case "unauthorized":
				requestCtx = context.Background()
			case "foreign-owner":
				requestCtx = ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 999})
			case "missing-node":
				nodeID = "missing"
			default:
				f, err := s.loadDefinition(ctx, wf)
				if err != nil {
					t.Fatal(err)
				}
				if kind == "image-node" {
					f.Workflow.Nodes[0].Role = roleImage
				} else if kind == "display-only" {
					f.Workflow.Nodes[0].MediaDisplayOnly = true
				} else {
					f.Workflow.PreviewKind = "task-states-v1"
				}
				if err := s.storeDefinition(ctx, f); err != nil {
					t.Fatal(err)
				}
			}
			value, err := s.ResolveNodeVideoSubmission(requestCtx, wf, nodeID, "missing_denied_1234567890")
			if err == nil || value.Closed {
				t.Fatal("无权或非生成目标可封存", value, err)
			}
			if _, err := s.repo.(nodeSubmissionRepository).LoadNodeSubmission(ctx, wf, "missing_denied_1234567890"); !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
				t.Fatal("拒绝后改写记录", err)
			}
		})
	}
	s, ctx, _, device := canvasFixture(t, "electron")
	wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 2)
	id := "shared_namespace_1234567890"
	image := resolveSubmissionEvidence(id, "failed", false)
	image.NodeID, image.Kind, image.RunID, image.Channel = "83", domain.NodeSubmissionKindImage, "img_original", "image"
	images := s.repo.(nodeImageRepository)
	if err := images.StoreNodeImageSubmission(ctx, wf, image); err != nil {
		t.Fatal(err)
	}
	value, err := s.ResolveNodeVideoSubmission(ctx, wf, "82", id)
	if err != nil || !value.Closed {
		t.Fatal("图片命名空间干扰视频缺失编号", value, err)
	}
	if after, err := images.LoadNodeImageSubmission(ctx, wf, id); err != nil || !reflect.DeepEqual(after, image) {
		t.Fatal("视频封存修改图片受理", after, err)
	}
	if value, err := s.ResolveNodeVideoSubmission(ctx, wf, "83", id); !errors.Is(err, domain.ErrNodeSubmissionNotFound) || value.Closed {
		t.Fatal("封存编号串到其他节点", value, err)
	}
	if _, err := s.SubmitNodeVideo(ctx, wf, "83", nodeSubmissionRequest(t, s, ctx, wf, "83", id)); !errors.Is(err, domain.ErrNodeSubmissionReuse) {
		t.Fatal("其他节点复用封存编号", err)
	}
	otherWF, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
	if _, err := s.NodeVideoSubmission(ctx, otherWF, "82", id); !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
		t.Fatal("跨工作流命中封存记录", err)
	}
}

type resolveNodeSubmissionGuard struct {
	Repository
	nodeSubmissionRepository
	nodeVideoStatusRepository
	fullReads, writes int
	writeError        error
}

func (r *resolveNodeSubmissionGuard) Load(context.Context, string) (workflowFile, error) {
	r.fullReads++
	return workflowFile{}, errors.New("不允许整图读取")
}

func (r *resolveNodeSubmissionGuard) LoadTaskOverview(context.Context, string) (domain.NodeTaskOverview, error) {
	r.fullReads++
	return domain.NodeTaskOverview{}, errors.New("不允许全节点投影")
}

func (r *resolveNodeSubmissionGuard) LoadNodeContext(context.Context, string, string) (domain.NodeTaskContext, error) {
	r.fullReads++
	return domain.NodeTaskContext{}, errors.New("封存不需要输入闭包")
}

func (r *resolveNodeSubmissionGuard) StoreNodeSubmission(ctx context.Context, wf string, record domain.NodeSubmissionRecord) error {
	r.writes++
	if r.writeError != nil {
		return r.writeError
	}
	return r.nodeSubmissionRepository.StoreNodeSubmission(ctx, wf, record)
}

func TestResolveNodeVideoSubmissionIsScopedAndStorageFailureDoesNotClose(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes = append(f.Workflow.Nodes, NodeDTO{ID: "unrelated", Role: roleImage, ImageCurrentID: "missing"})
	f.Workflow.Edges = append(f.Workflow.Edges, EdgeDTO{From: "missing", To: "unrelated"})
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	base := s.repo
	guard := &resolveNodeSubmissionGuard{Repository: base, nodeSubmissionRepository: base.(nodeSubmissionRepository), nodeVideoStatusRepository: base.(nodeVideoStatusRepository), writeError: errors.New("isolated storage failure")}
	s.repo = guard
	id := "storage_close_1234567890"
	value, err := s.ResolveNodeVideoSubmission(ctx, wf, "82", id)
	if err == nil || value.Closed || guard.writes != 1 || guard.fullReads != 0 {
		t.Fatal("存储失败被确认封存或读取整图", value, err, guard)
	}
	if _, err := s.NodeVideoSubmission(ctx, wf, "82", id); !errors.Is(err, domain.ErrNodeSubmissionNotFound) || guard.writes != 1 {
		t.Fatal("GET 修复或写入缺失记录", err, guard.writes)
	}
	guard.writeError = nil
	value, err = s.ResolveNodeVideoSubmission(ctx, wf, "82", id)
	if err != nil || !value.Closed || guard.fullReads != 0 {
		t.Fatal("无关坏节点阻止封存", value, err, guard.fullReads)
	}
}

func TestResolveNodeVideoSubmissionRacesLatePost(t *testing.T) {
	for i := range 16 {
		t.Run(fmt.Sprint(i), func(t *testing.T) {
			s, ctx, _, device := canvasFixture(t, "electron")
			wf, _ := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
			id := "racing_original_1234567890"
			req := nodeSubmissionRequest(t, s, ctx, wf, "82", id)
			start := make(chan struct{})
			var wg sync.WaitGroup
			var resolved domain.NodeVideoSubmissionResolutionDTO
			var submitted domain.NodeVideoSubmissionDTO
			var resolveErr, submitErr error
			wg.Go(func() { <-start; resolved, resolveErr = s.ResolveNodeVideoSubmission(ctx, wf, "82", id) })
			wg.Go(func() { <-start; submitted, submitErr = s.SubmitNodeVideo(ctx, wf, "82", req) })
			close(start)
			wg.Wait()
			if resolveErr != nil || submitErr != nil {
				t.Fatal(resolveErr, submitErr)
			}
			jobs, err := s.canvasVideos.Load(ctx, 1)
			if err != nil {
				t.Fatal(err)
			}
			if resolved.Closed {
				if submitted.Status != "failed" || len(jobs.Jobs) != 0 {
					t.Fatal("封存后迟到请求仍被接受", resolved, submitted, jobs)
				}
			} else if submitted.Status != "accepted" || len(jobs.Jobs) != 1 || jobs.Jobs[0].ID != submitted.RunID {
				t.Fatal("原受理被封存竞争破坏", resolved, submitted, jobs)
			}
		})
	}
}
