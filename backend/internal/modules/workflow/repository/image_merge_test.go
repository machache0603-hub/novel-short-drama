package repository

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

func TestImageMergeSaveChecksOrdinaryNodeState(t *testing.T) {
	for _, field := range []string{"title", "history", "adopted", "incoming"} {
		t.Run(field, func(t *testing.T) {
			r, ctx, original := nodeTestRepository(t, 2)
			expected, err := domain.ImageMergeState(original.Workflow.Nodes[0], original.Workflow.Edges...)
			if err != nil {
				t.Fatal(err)
			}
			stale, _ := r.LoadDefinition(ctx, original.Workflow.ID)
			stale.ExpectedImageMergeStates = map[string]string{"target": expected}
			changed, _ := r.LoadDefinition(ctx, original.Workflow.ID)
			switch field {
			case "title":
				changed.Workflow.Nodes[0].Title = "其他页面重命名"
			case "history":
				changed.Workflow.Nodes[0].ImageHistory = []domain.ImageVersionDTO{{ID: "new-version"}}
			case "adopted":
				changed.Workflow.Nodes[0].ImageCurrentID = "new-version"
			case "incoming":
				changed.Workflow.Edges = nil
			}
			if err := r.StoreDefinition(ctx, changed); err != nil {
				t.Fatal(err)
			}
			if err := r.StoreDefinition(ctx, stale); !errors.Is(err, domain.ErrNodeConflict) {
				t.Fatal("普通块合并CAS未保护并发修改", err)
			}
			current, _ := r.LoadDefinition(ctx, original.Workflow.ID)
			if field == "title" && current.Workflow.Nodes[0].Title != "其他页面重命名" {
				t.Fatal("覆盖了更新的标题")
			}
		})
	}
}

func TestImageMergeSavePreconditionDoesNotPersist(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 2)
	expected, err := domain.ImageMergeState(f.Workflow.Nodes[0], f.Workflow.Edges...)
	if err != nil {
		t.Fatal(err)
	}
	f.ExpectedImageMergeStates = map[string]string{"target": expected}
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	got, err := r.LoadDefinition(ctx, f.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(got)
	if got.ExpectedImageMergeStates != nil || strings.Contains(string(data), "ExpectedImageMergeStates") || strings.Contains(string(data), "imageMerges") {
		t.Fatal("请求期合并条件进入持久化或缓存")
	}
	got.Workflow.Nodes[0].Title = "后续普通编辑"
	if err := r.StoreDefinition(ctx, got); err != nil {
		t.Fatal("请求期CAS污染后续普通保存", err)
	}
}
