package app

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

func imageMergeFixture(t *testing.T) (*service, context.Context, string, SaveReq) {
	t.Helper()
	s := newTestService(t)
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "确认合并")
	if err != nil {
		t.Fatal(err)
	}
	file, err := s.repo.Load(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	prompt := "原始生成提示词"
	file.Workflow.Nodes = []NodeDTO{
		{ID: "target", Role: "image", Title: "角色", ImageCurrentID: "target-v", ImageHistory: []ImageVersionDTO{{ID: "target-v", Source: "upload", Attachment: AttachmentDTO{AssetID: "target-asset", Name: "角色.png", Kind: "img", Mime: "image/png", Size: 12}}}},
		{ID: "source", Role: "image", Title: "角色", Model: "source-model", ImageCurrentID: "source-generated", ImageGeneration: &ImageGenerationDTO{ID: "source-generated", Status: "succeeded"}, ImageHistory: []ImageVersionDTO{
			{ID: "source-generated", Source: "generated", Prompt: prompt, Model: "original-model", CreatedAt: "2026-11-15T00:00:00Z", Params: &ImageConfigDTO{Quality: "high", Prompt: &prompt}, References: []AttachmentDTO{{AssetID: "ref", Name: "原图.png", Kind: "img"}}, Attachment: AttachmentDTO{AssetID: "source-asset", Name: "角色.png", Kind: "img", Mime: "image/png", Size: 15}},
			{ID: "source-upload", Source: "upload", Attachment: AttachmentDTO{AssetID: "same-name-different-asset", Name: "角色.png", Kind: "img", Mime: "image/png", Size: 16}},
		}},
		{ID: "consumer", Role: "video", Title: "下游", Model: "mock", Input: "{{图片:source:角色.png}}"},
		{ID: "unrelated", Role: "image", Title: "其他", ImageDisplayOnly: true},
	}
	file.Workflow.Edges = []EdgeDTO{{From: "source", To: "consumer"}}
	if err := s.repo.Store(ctx, file); err != nil {
		t.Fatal(err)
	}
	canvas, err := s.GetCanvas(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	req := SaveReq{Name: canvas.Workflow.Name, NodeVersions: map[string]string{}, DeletedNodeIDs: []string{"source"}, Edges: []EdgeDTO{{From: "target", To: "consumer"}}}
	var source NodeDTO
	for _, node := range canvas.Workflow.Nodes {
		req.NodeVersions[node.ID] = node.TaskRevision
		if node.ID == "source" {
			source = node
			continue
		}
		if node.ID == "consumer" {
			node.Input = "{{图片:target:角色.png}}"
		}
		req.Nodes = append(req.Nodes, node)
	}
	merge := domain.ImageMergeRequest{SourceNodeID: "source", TargetNodeID: "target", SourceCurrentID: source.ImageCurrentID, TargetCurrentID: "target-v", SourceTitle: "角色", TargetTitle: "角色"}
	for _, version := range source.ImageHistory {
		id := "copy-" + version.ID
		merge.Versions = append(merge.Versions, domain.ImageMergeVersion{SourceVersionID: version.ID, TargetVersionID: id})
		version.ID, version.Source, version.Prompt, version.Model = id, "asset", "客户端不能替换原快照", "forged"
		req.Nodes[0].ImageHistory = append(req.Nodes[0].ImageHistory, version)
	}
	req.ImageMerges = []domain.ImageMergeRequest{merge}
	return s, ctx, detail.Workflow.ID, req
}

func TestCanvasImageMergeCopiesVerifiedHistoryAndUndoRedo(t *testing.T) {
	s, ctx, wf, req := imageMergeFixture(t)
	before, _ := s.repo.Load(ctx, wf)
	original, err := s.GetCanvas(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	// 原视频/图片受理证据已终态，也不能因合并被重写或搬到目标。
	video := domain.NodeSubmissionRecord{SubmissionID: "original-video-request", NodeID: "source", PayloadHash: "v", Phase: "failed", ErrorMessage: "原证据"}
	image := domain.NodeSubmissionRecord{Kind: "image", SubmissionID: "original-image-request", NodeID: "source", PayloadHash: "i", Phase: "failed", RunID: "source-generated"}
	if err := s.repo.(nodeSubmissionRepository).StoreNodeSubmission(ctx, wf, video); err != nil {
		t.Fatal(err)
	}
	if err := s.repo.(nodeImageRepository).StoreNodeImageSubmission(ctx, wf, image); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := s.Save(ctx, wf, req); err != nil {
			t.Fatal(err)
		}
		if err := s.Save(ctx, wf, req); err != nil {
			t.Fatal("保存回执丢失后，同一映射不能只读确认已合并副本", err)
		}
		merged, err := s.repo.Load(ctx, wf)
		if err != nil {
			t.Fatal(err)
		}
		if len(merged.Workflow.Nodes) != 3 || len(merged.DeletedNodeHistory) != 1 {
			t.Fatal("未保留原来源归档")
		}
		target := merged.Workflow.Nodes[0]
		if target.ImageCurrentID != "target-v" || target.Attachments[0].AssetID != "target-asset" || target.ImageGeneration != nil || len(target.ImageHistory) != 3 {
			t.Fatal("目标采用版本或运行身份发生变化", target)
		}
		for index, source := range before.Workflow.Nodes[1].ImageHistory {
			copy := target.ImageHistory[index+1]
			if copy.Source != "asset" || copy.ID == source.ID {
				t.Fatal("跨节点移动了生成身份")
			}
			copy.ID, copy.Source = source.ID, source.Source
			if !reflect.DeepEqual(copy, source) {
				t.Fatal("未从原服务器历史复制完整快照", copy, source)
			}
		}
		if !reflect.DeepEqual(merged.DeletedNodeHistory[0].ImageHistory, before.Workflow.Nodes[1].ImageHistory) {
			t.Fatal("来源历史改变")
		}
		v, _ := s.repo.(nodeSubmissionRepository).LoadNodeSubmission(ctx, wf, video.SubmissionID)
		i, _ := s.repo.(nodeImageRepository).LoadNodeImageSubmission(ctx, wf, image.SubmissionID)
		if !reflect.DeepEqual(v, video) || !reflect.DeepEqual(i, image) {
			t.Fatal("受理记录被合并改写")
		}
		undo := SaveReq{Name: req.Name, Nodes: original.Workflow.Nodes, Edges: original.Workflow.Edges, NodeVersions: map[string]string{}}
		view, err := s.GetCanvas(ctx, wf)
		if err != nil {
			t.Fatal(err)
		}
		for _, node := range view.Workflow.Nodes {
			undo.NodeVersions[node.ID] = node.TaskRevision
		}
		if err := s.Save(ctx, wf, undo); err != nil {
			t.Fatal(err)
		}
		restored, _ := s.repo.Load(ctx, wf)
		if len(restored.Workflow.Nodes[0].ImageHistory) != 1 || len(restored.DeletedNodeHistory) != 0 || !reflect.DeepEqual(restored.Workflow.Nodes[1].ImageHistory, before.Workflow.Nodes[1].ImageHistory) || restored.Workflow.Nodes[1].ImageGeneration != nil {
			t.Fatal("撤销未恢复原历史，或恢复了旧运行")
		}
		// 重做沿用相同副本ID，不新生成；刷新内容版本作为本次保存的CAS。
		view, _ = s.GetCanvas(ctx, wf)
		for _, node := range view.Workflow.Nodes {
			req.NodeVersions[node.ID] = node.TaskRevision
		}
	}
}

func TestCanvasImageMergeRejectsStaleOrForgedPlanAtomically(t *testing.T) {
	for name, change := range map[string]func(*SaveReq){
		"asset_swapped":           func(req *SaveReq) { req.Nodes[0].ImageHistory[1].Attachment.AssetID = "other" },
		"generated_ownership":     func(req *SaveReq) { req.Nodes[0].ImageHistory[1].Source = "generated" },
		"reused_id":               func(req *SaveReq) { req.ImageMerges[0].Versions[0].TargetVersionID = "source-generated" },
		"missing_version":         func(req *SaveReq) { req.ImageMerges[0].Versions = req.ImageMerges[0].Versions[:1] },
		"missing_delete":          func(req *SaveReq) { req.DeletedNodeIDs = nil },
		"missing_cas":             func(req *SaveReq) { delete(req.NodeVersions, "consumer") },
		"source_selected_changed": func(req *SaveReq) { req.ImageMerges[0].SourceCurrentID = "source-upload" },
		"source_renamed":          func(req *SaveReq) { req.ImageMerges[0].SourceTitle = "另一个同名候选" },
		"target_selected_changed": func(req *SaveReq) { req.ImageMerges[0].TargetCurrentID = "other" },
		"lost_target_history": func(req *SaveReq) {
			req.Nodes[0].ImageHistory = req.Nodes[0].ImageHistory[1:]
			req.Nodes[0].ImageCurrentID = "copy-source-generated"
		},
	} {
		t.Run(name, func(t *testing.T) {
			s, ctx, wf, req := imageMergeFixture(t)
			before, _ := s.repo.Load(ctx, wf)
			bytesBefore, _ := json.Marshal(before)
			change(&req)
			if err := s.Save(ctx, wf, req); err == nil {
				t.Fatal("接受过期或伪造合并")
			}
			after, _ := s.repo.Load(ctx, wf)
			bytesAfter, _ := json.Marshal(after)
			if string(bytesBefore) != string(bytesAfter) {
				t.Fatal("拒绝后仍部分改变画布或归档")
			}
		})
	}
}

func TestCanvasImageMergeBlocksRelatedPendingAndUnknown(t *testing.T) {
	for _, kind := range []string{"image_worker", "admitting", "video_pending", "video_unknown", "image_pending", "image_unknown", "batch_review", "stable_token", "asset_alias", "canvas_upload_unknown", "canvas_register_unknown", "canvas_workspace_unknown", "canvas_node_unknown", "canvas_submit_unknown", "browser_stopped_unknown", "browser_upload_unknown", "browser_register_unknown", "independent_unknown"} {
		t.Run(kind, func(t *testing.T) {
			s, ctx, wf, req := imageMergeFixture(t)
			file, _ := s.repo.Load(ctx, wf)
			nodeID := "consumer"
			switch kind {
			case "image_worker":
				file.Workflow.Nodes[0].ImageGeneration = &ImageGenerationDTO{ID: "waiting", Status: "running", Paused: true}
			case "admitting":
				s.nodeSubmissionActive.Store(nodeSubmissionKey(1, wf, "target"), "waiting")
			case "batch_review":
				file.VideoBatch = &repository.VideoBatchRecord{Batch: domain.VideoBatchDTO{ID: "batch", Status: "paused", Items: []domain.VideoBatchItem{{NodeID: nodeID, Status: "review"}}}}
			case "stable_token":
				file.Workflow.Edges = nil
			case "asset_alias":
				file.Workflow.Nodes[2].Input = "{{参考图:same-name-different-asset}}"
			case "canvas_upload_unknown", "canvas_register_unknown", "canvas_workspace_unknown", "canvas_node_unknown", "canvas_submit_unknown":
				s.canvasVideos = repository.NewCanvasVideoStore(t.TempDir(), nil)
				job := domain.CanvasVideoJob{ID: "cv_original", WorkflowID: wf, NodeID: nodeID, Phase: "stopped", Submission: "none", Published: true, Checkpoint: &domain.CanvasVideoCheckpoint{Submission: "none", References: []domain.CanvasVideoReferenceCheckpoint{{AssetID: "source-asset", Phase: "intent"}}}}
				if kind == "canvas_submit_unknown" {
					job.Submission, job.Checkpoint.Submission, job.Checkpoint.References = "unknown", "unknown", nil
				}
				if kind == "canvas_register_unknown" {
					job.Checkpoint.References[0].Phase = "register_intent"
				}
				if kind == "canvas_workspace_unknown" {
					job.Checkpoint.Stage, job.Checkpoint.References = "create_intent", nil
				}
				if kind == "canvas_node_unknown" {
					job.Checkpoint.Stage, job.Checkpoint.References = "node_intent", nil
				}
				if err := s.canvasVideos.Save(ctx, 1, domain.CanvasVideoState{Jobs: []domain.CanvasVideoJob{job}}); err != nil {
					t.Fatal(err)
				}
			case "browser_stopped_unknown", "browser_upload_unknown", "browser_register_unknown":
				s.browserVideos = repository.NewBrowserVideoStore(t.TempDir(), nil)
				job := domain.BrowserVideoJob{ID: "br_original", WorkflowID: wf, NodeID: nodeID, Phase: "stopped", SubmissionStarted: true, Published: true}
				if kind == "browser_upload_unknown" {
					job.SubmissionStarted, job.ReferenceUploads = false, []domain.BrowserReferenceUpload{{ID: "original-upload", AssetID: "source-asset", Phase: "uncertain"}}
				}
				if kind == "browser_register_unknown" {
					job.SubmissionStarted, job.ErrorCode, job.Preparation = false, "uncertain", &domain.BrowserVideoPreparation{Step: "direct-bind"}
				}
				if err := s.browserVideos.Save(ctx, 1, domain.BrowserVideoState{Jobs: []domain.BrowserVideoJob{job}}); err != nil {
					t.Fatal(err)
				}
			case "independent_unknown":
				if err := s.repo.(independentRunRepository).StoreIndependentRun(ctx, wf, RunDTO{ID: "vr_original", VideoNodeID: nodeID, Status: "stopped", States: map[string]NodeRunDTO{nodeID: {Status: "failed", VideoProgress: &contract.VideoProgressDTO{Phase: "submission_unknown"}}}}); err != nil {
					t.Fatal(err)
				}
			}
			if err := s.repo.Store(ctx, file); err != nil {
				t.Fatal(err)
			}
			if kind != "image_worker" && kind != "admitting" && kind != "batch_review" && !strings.HasPrefix(kind, "canvas_") && !strings.HasPrefix(kind, "browser_") && kind != "independent_unknown" {
				record := domain.NodeSubmissionRecord{SubmissionID: "pending-original-request", NodeID: nodeID, PayloadHash: "same", Phase: "pending"}
				if kind == "video_unknown" || kind == "image_unknown" {
					record.Phase, record.DispatchIntent = "unknown", true
				}
				if kind == "image_pending" || kind == "image_unknown" {
					record.Kind = "image"
					if err := s.repo.(nodeImageRepository).StoreNodeImageSubmission(ctx, wf, record); err != nil {
						t.Fatal(err)
					}
				} else if err := s.repo.(nodeSubmissionRepository).StoreNodeSubmission(ctx, wf, record); err != nil {
					t.Fatal(err)
				}
			}
			// 获取本轮当前CAS，确保失败确因原任务保护而非过期编辑。
			view, _ := s.GetCanvas(ctx, wf)
			for _, node := range view.Workflow.Nodes {
				req.NodeVersions[node.ID] = node.TaskRevision
			}
			if err := s.Save(ctx, wf, req); !errors.Is(err, domain.ErrImageMergeBusy) {
				t.Fatal("未阻挡相关原任务", err)
			}
		})
	}
}

func TestCanvasImageMergeIgnoresUnrelatedWorkAndChecksOwner(t *testing.T) {
	s, ctx, wf, req := imageMergeFixture(t)
	file, _ := s.repo.Load(ctx, wf)
	file.Workflow.Nodes[3].ImageGeneration = &ImageGenerationDTO{ID: "unrelated", Status: "running", Paused: true}
	s.runs["unrelated-live"] = &liveRun{id: "unrelated-live", ownerID: 1, wfID: wf, status: "running", states: map[string]*NodeRunDTO{"unrelated": {Status: "running"}}}
	if err := s.repo.Store(ctx, file); err != nil {
		t.Fatal(err)
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 99})
	if err := s.Save(other, wf, req); !errors.Is(err, ErrNotFound) {
		t.Fatal("跨账号合并", err)
	}
	if err := s.Save(ctx, wf, req); err != nil {
		t.Fatal("无关图片运行阻挡合并", err)
	}
}

func TestCanvasImageMergeFixedAssetDoesNotFollowNode(t *testing.T) {
	s, ctx, wf, req := imageMergeFixture(t)
	file, _ := s.repo.Load(ctx, wf)
	file.Workflow.Edges, req.Edges = nil, nil
	file.Workflow.Nodes[2].Input = "{{参考图:source-asset}} {{附件:角色.png}}"
	file.Workflow.Nodes[2].Attachments = []AttachmentDTO{{AssetID: "source-asset", Name: "角色.png", Kind: "img"}}
	file.Workflow.Nodes[2].Video = &VideoParamsDTO{FirstFrameAssetID: "source-asset"}
	if err := s.repo.Store(ctx, file); err != nil {
		t.Fatal(err)
	}
	req.Nodes[1] = file.Workflow.Nodes[2]
	record := domain.NodeSubmissionRecord{SubmissionID: "fixed-asset-original-request", NodeID: "consumer", PayloadHash: "fixed", Phase: "unknown", DispatchIntent: true}
	if err := s.repo.(nodeSubmissionRepository).StoreNodeSubmission(ctx, wf, record); err != nil {
		t.Fatal(err)
	}
	if err := s.Save(ctx, wf, req); err != nil {
		t.Fatal("固定素材未变化，却因同asset或同名而阻挡", err)
	}
	merged, _ := s.repo.Load(ctx, wf)
	consumer := merged.Workflow.Nodes[1]
	if consumer.Attachments[0].AssetID != "source-asset" || consumer.Video.FirstFrameAssetID != "source-asset" || consumer.Input != file.Workflow.Nodes[2].Input {
		t.Fatal("合并重定向了固定资产")
	}
}

func TestCanvasImageMergeAffectedScopeUsesNodeIdentity(t *testing.T) {
	before := WorkflowDTO{Nodes: []NodeDTO{
		{ID: "source"}, {ID: "target"},
		{ID: "token", Input: "{{图片:source:旧名}}"},
		{ID: "chain", Input: "{{任务:token:任务}}"},
		{ID: "auto", AutoOutputFor: "chain"},
		{ID: "action", CanvasActionFor: "auto"},
		{ID: "fixed", Input: "{{参考图:asset}} {{附件:旧名}}", Attachments: []AttachmentDTO{{AssetID: "asset", Name: "旧名"}}},
	}, Edges: []EdgeDTO{{From: "action", To: "edge"}, {From: "source", To: "version", Kind: "version"}}}
	got := imageMergeAffected(before, WorkflowDTO{}, map[string]bool{"source": true, "target": true})
	for _, id := range []string{"source", "target", "token", "chain", "auto", "action", "edge"} {
		if !got[id] {
			t.Fatal("漏掉节点依赖", id)
		}
	}
	if got["fixed"] || got["version"] {
		t.Fatal("把固定素材或版本边当成运行依赖", got)
	}
}

func TestCanvasImageMergeRejectsLossOfOriginalUndoArchive(t *testing.T) {
	s, ctx, wf, req := imageMergeFixture(t)
	file, _ := s.repo.Load(ctx, wf)
	file.Workflow.Nodes[1].ImageHistory[0].Prompt = strings.Repeat("x", deletedNodeHistoryBytes+1)
	if err := s.prepareCanvasImageMerges(ctx, wf, &req, &file); !errors.Is(err, domain.ErrImageMergeInvalid) {
		t.Fatal("来源超出既有归档容量仍删除，无法原样撤销", err)
	}
}
