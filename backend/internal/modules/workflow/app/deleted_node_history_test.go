package app

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestCanvasUndoDeletionRestoresServerHistoryAfterSave(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "撤销删除")
	if err != nil {
		t.Fatal(err)
	}
	f, err := s.repo.Load(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes = []NodeDTO{
		{ID: "image", Role: "image", ImageCurrentID: "picture", ImageHistory: []ImageVersionDTO{{ID: "picture", Source: "generated", Attachment: AttachmentDTO{AssetID: "asset", Kind: "img", Mime: "image/png"}, Prompt: "原始提示词\n\n  换行", Model: "image-model"}}},
		{ID: "video", Role: "video", ResultCurrentID: "result", ResultHistory: []NodeResultDTO{{ID: "result", RunID: "expired-run", State: NodeRunDTO{Status: "done", OutputAssetID: "clip", OutputMime: "video/mp4", VideoSnapshot: &VideoSnapshotDTO{Prompt: "原视频提示词"}}}}},
	}
	original := append([]NodeDTO(nil), f.Workflow.Nodes...)
	if err := s.repo.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	preview, err := s.GetCanvas(ctx, f.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := s.Save(ctx, f.Workflow.ID, SaveReq{Name: "删除", Nodes: []NodeDTO{}, DeletedNodeIDs: []string{"image", "video"}}); err != nil {
			t.Fatal(err)
		}
		removed, err := s.repo.Load(ctx, f.Workflow.ID)
		if err != nil || len(removed.Workflow.Nodes) != 0 || len(removed.DeletedNodeHistory) != 2 {
			t.Fatal("未保留私有历史", removed, err)
		}
		public, err := s.GetCanvas(ctx, f.Workflow.ID)
		payload, _ := json.Marshal(public)
		if err != nil || strings.Contains(string(payload), "原始提示词") || strings.Contains(string(payload), "deletedNodeHistory") {
			t.Fatal("私有快照泄露到首屏", err)
		}
		forged := append([]NodeDTO(nil), preview.Workflow.Nodes...)
		forged[1].ResultCurrentID = "forged"
		if err := s.Save(ctx, f.Workflow.ID, SaveReq{Name: "伪造版本", Nodes: forged}); !errors.Is(err, ErrRunNotFound) {
			t.Fatal("接受客户端伪造结果", err)
		}
		if err := s.Save(ctx, f.Workflow.ID, SaveReq{Name: "恢复", Nodes: preview.Workflow.Nodes}); err != nil {
			t.Fatal(err)
		}
		restored, err := s.repo.Load(ctx, f.Workflow.ID)
		if err != nil || len(restored.DeletedNodeHistory) != 0 {
			t.Fatal("恢复后未释放归档", err)
		}
		if !reflect.DeepEqual(restored.Workflow.Nodes[0].ImageHistory, original[0].ImageHistory) || !reflect.DeepEqual(restored.Workflow.Nodes[1].ResultHistory, original[1].ResultHistory) {
			t.Fatal("丢失图片或视频历史")
		}
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 999})
	if err := s.Save(other, f.Workflow.ID, SaveReq{Name: "越权", Nodes: preview.Workflow.Nodes}); !errors.Is(err, ErrNotFound) {
		t.Fatal("跨账号恢复", err)
	}
}

func TestDeletedNodeHistoryIsBoundedAndDoesNotRetainRuntime(t *testing.T) {
	nodes := make([]NodeDTO, deletedNodeHistoryLimit+1)
	for i := range nodes {
		nodes[i] = NodeDTO{ID: strings.Repeat("x", i+1), ImageHistory: []ImageVersionDTO{{ID: "v"}}, ImageGeneration: &ImageGenerationDTO{Status: "running"}, Input: "草稿"}
	}
	got := retainDeletedNodeHistory(nil, nodes, nil)
	if len(got) != deletedNodeHistoryLimit || got[0].ID != nodes[1].ID || got[0].ImageGeneration != nil || got[0].Input != "" {
		t.Fatal("边界或运行状态保护失效")
	}
	if again := retainDeletedNodeHistory(got, nil, nil); &again[0] != &got[0] {
		t.Fatal("普通保存重复复制历史")
	}
	large := NodeDTO{ID: "large", ImageHistory: []ImageVersionDTO{{ID: "big", Prompt: strings.Repeat("x", deletedNodeHistoryBytes+1)}}}
	if got := retainDeletedNodeHistory(nil, []NodeDTO{large}, nil); len(got) != 0 {
		t.Fatal("超大删除历史未清理")
	}
	if mixed := retainDeletedNodeHistory(got[:1], []NodeDTO{large}, nil); len(mixed) != 1 || mixed[0].ID != got[0].ID {
		t.Fatal("超大单条记录挤掉已有历史")
	}
}
