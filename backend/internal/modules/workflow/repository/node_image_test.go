package repository

import (
	"context"
	"errors"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func imageTestNodes() ([]domain.NodeDTO, []domain.EdgeDTO) {
	a := domain.AttachmentDTO{AssetID: "asset-a", Name: "同名.png", Kind: "img"}
	b := domain.AttachmentDTO{AssetID: "asset-b", Name: "同名.png", Kind: "img"}
	prompt := "下一轮来源提示词"
	nodes := []domain.NodeDTO{
		{ID: "target", Role: "image", IO: true, Model: "route-image:gpt-image-2"},
		{ID: "source", Role: "image", IO: true, ImageCurrentID: "va", Attachments: []domain.AttachmentDTO{a}, Image: &domain.ImageConfigDTO{Prompt: &prompt},
			ImageHistory: []domain.ImageVersionDTO{{ID: "va", Attachment: a, Source: "upload"}, {ID: "vb", Attachment: b, Source: "upload"}}},
		{ID: "upstream", Role: "work", Input: "来源的历史上游不参与"},
		{ID: "unrelated", Role: "image", IO: true, ImageCurrentID: "missing"},
	}
	edges := []domain.EdgeDTO{{From: "source", To: "target"}, {From: "upstream", To: "source"}}
	return nodes, edges
}

// runImageRepositoryContract 同一组断言同时用于文件存储与 PostgreSQL。
func runImageRepositoryContract(t *testing.T, r NodeImageRepository, store func(WorkflowFile) error, load func(string) (WorkflowFile, error), ctx context.Context, wf string) {
	t.Helper()
	nodes, edges := imageTestNodes()
	if err := store(WorkflowFile{OwnerID: 1, Workflow: WorkflowDTO{ID: wf, Name: "图片节点", UpdatedAt: "2026-11-15T00:00:00Z", Nodes: nodes, Edges: edges}}); err != nil {
		t.Fatal(err)
	}
	context1, err := r.LoadNodeImageContext(ctx, wf, "target")
	if err != nil {
		t.Fatal(err)
	}
	if len(context1.Nodes) != 2 || len(context1.Edges) != 1 || context1.ContentVersion == "" {
		t.Fatalf("image context must contain only target and direct source: %d nodes %d edges", len(context1.Nodes), len(context1.Edges))
	}
	// 来源的下一轮提示词草稿不改变本次输入版本；来源改选版本会改变。
	source := context1.Nodes["source"]
	next := "来源新草稿"
	source.Image = &domain.ImageConfigDTO{Prompt: &next}
	if _, err := r.CommitNodeImageDrafts(ctx, wf, []domain.NodeDraftPatch{{Node: source, BaseRevision: source.TaskRevision}}, nil, "source"); err != nil {
		t.Fatal(err)
	}
	context2, _ := r.LoadNodeImageContext(ctx, wf, "target")
	if context2.ContentVersion != context1.ContentVersion {
		t.Fatal("unused source draft changed the image input version")
	}
	source = context2.Nodes["source"]
	source.ImageCurrentID, source.Attachments = "vb", []domain.AttachmentDTO{source.ImageHistory[1].Attachment}
	if _, err := r.CommitNodeImageDrafts(ctx, wf, []domain.NodeDraftPatch{{Node: source, BaseRevision: source.TaskRevision}}, nil, "source"); err != nil {
		t.Fatal(err)
	}
	context3, _ := r.LoadNodeImageContext(ctx, wf, "target")
	if context3.ContentVersion == context2.ContentVersion {
		t.Fatal("adopted source version did not change the image input version")
	}
	// 服务端进度只改生成字段，不推进内容版本，也保留最新草稿。
	target := context3.Node
	userPrompt := "最新草稿"
	target.Image = &domain.ImageConfigDTO{Prompt: &userPrompt}
	committed, err := r.CommitNodeImageDrafts(ctx, wf, []domain.NodeDraftPatch{{Node: target, BaseRevision: target.TaskRevision, ReplaceIncoming: true, Incoming: context3.Edges}}, context3.Edges, "target")
	if err != nil {
		t.Fatal(err)
	}
	revision := committed.Node.TaskRevision
	updated, err := r.UpdateNodeServerState(ctx, wf, "target", func(n *domain.NodeDTO) (bool, error) {
		n.ImageGeneration = &domain.ImageGenerationDTO{ID: "img_repo0001", Status: "running", Phase: "generating", Progress: 30}
		return true, nil
	})
	if err != nil || updated.TaskRevision != revision || updated.Image == nil || *updated.Image.Prompt != userPrompt {
		t.Fatalf("server progress changed draft or revision: %+v %v", updated.Image, err)
	}
	states, err := r.LoadNodeImageStates(ctx, wf, []string{"target", "upstream", "missing"})
	if err != nil || len(states) != 3 || states[0].ImageGeneration.ID != "img_repo0001" || !states[1].Missing || !states[2].Missing {
		t.Fatalf("states: %+v %v", states, err)
	}
	// 发布结果按原任务原子写入历史与选择；结果读取只返回该版本。
	_, err = r.UpdateNodeServerState(ctx, wf, "target", func(n *domain.NodeDTO) (bool, error) {
		version := domain.ImageVersionDTO{ID: "img_repo0001", Source: "generated", Attachment: domain.AttachmentDTO{AssetID: "result", Kind: "img"}}
		n.ImageHistory = append(n.ImageHistory, version)
		n.ImageCurrentID, n.Attachments = version.ID, []domain.AttachmentDTO{version.Attachment}
		n.ImageGeneration = &domain.ImageGenerationDTO{ID: "img_repo0001", Status: "succeeded", Progress: 100}
		return true, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	result, err := r.LoadNodeImageResult(ctx, wf, "target", "img_repo0001")
	if err != nil || result.Version == nil || result.ImageCurrentID != "img_repo0001" || result.TaskRevision == revision {
		t.Fatalf("result: %+v %v", result, err)
	}
	if _, err := r.LoadNodeImageResult(ctx, wf, "target", "img_other"); !errors.Is(err, domain.ErrRunNotFound) {
		t.Fatal("unknown generation returned a result")
	}
	materialized, err := load(wf)
	if err != nil {
		t.Fatal(err)
	}
	for _, node := range materialized.Workflow.Nodes {
		if node.ID == "target" && (node.ImageCurrentID != "img_repo0001" || *node.Image.Prompt != userPrompt) {
			t.Fatal("whole definition lost server result or user draft")
		}
	}
	if _, err := r.UpdateNodeServerState(ctx, wf, "gone", func(*domain.NodeDTO) (bool, error) { return true, nil }); !errors.Is(err, domain.ErrNodeNotFound) {
		t.Fatal("server update recreated a deleted node")
	}
	// 图片受理记录与视频记录分开存放，同编号互不命中。
	record := domain.NodeSubmissionRecord{Kind: domain.NodeSubmissionKindImage, SubmissionID: "shared-id-0000000001", NodeID: "target", PayloadHash: "image", RunID: "img_repo0002", Phase: "pending", CreatedAt: "2026-11-15T00:00:01Z", UpdatedAt: "2026-11-15T00:00:01Z"}
	if err := r.StoreNodeImageSubmission(ctx, wf, record); err != nil {
		t.Fatal(err)
	}
	if videoRepo, ok := r.(NodeRepository); ok {
		if _, err := videoRepo.LoadNodeSubmission(ctx, wf, record.SubmissionID); !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
			t.Fatal("image record visible as video submission")
		}
		if _, err := videoRepo.PendingNodeSubmission(ctx, wf, "target"); !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
			t.Fatal("image record reinterpreted as pending video")
		}
	}
	pending, err := r.PendingNodeImageSubmission(ctx, wf, "target")
	if err != nil || pending.SubmissionID != record.SubmissionID {
		t.Fatalf("pending image record: %+v %v", pending, err)
	}
	changed := record
	changed.PayloadHash = "other"
	if err := r.StoreNodeImageSubmission(ctx, wf, changed); !errors.Is(err, domain.ErrNodeSubmissionConflict) {
		t.Fatal("same submission id stored different content")
	}
	video := record
	video.Kind = ""
	if err := r.StoreNodeImageSubmission(ctx, wf, video); !errors.Is(err, domain.ErrNodeSubmissionConflict) {
		t.Fatal("untyped record written to image namespace")
	}
	record.Phase, record.DispatchIntent = "accepted", true
	if err := r.StoreNodeImageSubmission(ctx, wf, record); err != nil {
		t.Fatal(err)
	}
	if _, err := r.PendingNodeImageSubmission(ctx, wf, "target"); !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
		t.Fatal("accepted record still pending")
	}
	// 整图保存保留图片受理记录。
	whole, err := load(wf)
	if err != nil {
		t.Fatal(err)
	}
	if err := store(whole); err != nil {
		t.Fatal(err)
	}
	kept, err := r.LoadNodeImageSubmission(ctx, wf, record.SubmissionID)
	if err != nil || kept.Phase != "accepted" {
		t.Fatalf("whole save dropped image submission record: %+v %v", kept, err)
	}
}

func TestNodeImageRepositoryFS(t *testing.T) {
	r, err := newFSRepository(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	runImageRepositoryContract(t, r, func(f WorkflowFile) error { return r.StoreDefinition(ctx, f) }, func(id string) (WorkflowFile, error) { return r.LoadDefinition(ctx, id) }, ctx, "wf_image_fs")
}

func TestNodeImageRepositoryPostgres(t *testing.T) {
	r, ctx := nodeTestPG(t)
	runImageRepositoryContract(t, r, func(f WorkflowFile) error { return r.StoreDefinition(ctx, f) }, func(id string) (WorkflowFile, error) { return r.LoadDefinition(ctx, id) }, ctx, "wf_image_pg")
}
