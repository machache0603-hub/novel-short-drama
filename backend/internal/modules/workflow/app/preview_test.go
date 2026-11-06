package app

import (
	"context"
	"errors"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestTaskStatePreviewPersistsWithoutRunsAndRejectsGeneration(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "任务块样式测试")
	if err != nil {
		t.Fatal(err)
	}
	id := detail.Workflow.ID
	f, err := s.repo.Load(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.PreviewKind = "task-states-v1"
	f.Workflow.Nodes = []NodeDTO{{ID: "image", Title: "图片空态", Role: roleImage}, {ID: "video", Title: "视频暂停", Role: roleVideo}, {ID: "text", Title: "文字错误", Role: "work"}}
	if err := s.repo.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	got, err := s.Get(ctx, id)
	if err != nil || got.Workflow.PreviewKind != "task-states-v1" || got.LastRun != nil {
		t.Fatalf("preview load: %+v, %v", got, err)
	}
	if err := s.Save(ctx, id, SaveReq{Name: "修改", Nodes: f.Workflow.Nodes}); !errors.Is(err, ErrWorkflowPreview) {
		t.Fatalf("save: %v", err)
	}
	for _, node := range f.Workflow.Nodes {
		if _, err := s.StartRun(ctx, id, node.ID, "single"); !errors.Is(err, ErrWorkflowPreview) {
			t.Fatalf("run %s: %v", node.ID, err)
		}
	}
	if err := s.GenerateImage(ctx, id, "image"); !errors.Is(err, ErrWorkflowPreview) {
		t.Fatalf("image: %v", err)
	}
	after, err := s.repo.Load(ctx, id)
	if err != nil || after.LastRun != nil || len(after.Runs) != 0 || after.Workflow.Name != f.Workflow.Name {
		t.Fatalf("preview mutated: %+v, %v", after, err)
	}
	for _, node := range after.Workflow.Nodes {
		if node.ImageGeneration != nil {
			t.Fatal("preview created an image generation")
		}
	}
	if list := usageList(t, s); len(list) != 0 {
		t.Fatalf("preview wrote usage: %+v", list)
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 987})
	if _, err := s.Get(other, id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("preview leaked to another owner: %v", err)
	}
}
