package app

import (
	"backend/internal/pkg/ctxutil"
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func TestCanvasGroupsPersistWithoutChangingExecutionGraph(t *testing.T) {
	s := newTestService(t)
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
	detail, err := s.Create(ctx, "分组")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{{ID: "a", IO: true, X: 12.375, Y: -93.625}, {ID: "b", Role: roleVideo, VideoPreferred: true}}
	edges := []EdgeDTO{{From: "a", To: "b"}}
	groups := []GroupDTO{{ID: "g", Name: "第一集", NodeIDs: []string{"a", "b"}, Collapsed: true}}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "分组", Nodes: nodes, Edges: edges, Groups: groups}); err != nil {
		t.Fatal(err)
	}
	stored, err := s.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(stored.Workflow.Groups, groups) || !reflect.DeepEqual(stored.Workflow.Edges, edges) || !stored.Workflow.Nodes[1].VideoPreferred {
		t.Fatalf("分组/采用标记未持久化: %+v", stored.Workflow)
	}
	if stored.Workflow.Nodes[0].X != nodes[0].X || stored.Workflow.Nodes[0].Y != nodes[0].Y {
		t.Fatal("自动整理产生的小数坐标必须无损保留")
	}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "旧客户端删除成员", Nodes: nodes[:1], Edges: []EdgeDTO{}}); err != nil {
		t.Fatal(err)
	}
	stored, _ = s.Get(ctx, detail.Workflow.ID)
	if !reflect.DeepEqual(stored.Workflow.Groups[0].NodeIDs, []string{"a"}) {
		t.Fatal("旧客户端保存未保留有效成员")
	}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "解散分组", Nodes: nodes[:1], Groups: []GroupDTO{}}); err != nil {
		t.Fatal(err)
	}
	stored, _ = s.Get(ctx, detail.Workflow.ID)
	if len(stored.Workflow.Groups) != 0 {
		t.Fatal("显式空分组应清除")
	}
}

func TestCanvasGroupValidation(t *testing.T) {
	nodes := []NodeDTO{{ID: "a"}, {ID: "b"}}
	valid := GroupDTO{ID: "g", Name: "第一集", NodeIDs: []string{"a"}}
	for _, groups := range [][]GroupDTO{
		{{ID: "", Name: "第一集", NodeIDs: []string{"a"}}},
		{{ID: "g", Name: " ", NodeIDs: []string{"a"}}},
		{{ID: "g", Name: strings.Repeat("字", 81), NodeIDs: []string{"a"}}},
		{{ID: "g", Name: "分\n组", NodeIDs: []string{"a"}}},
		{{ID: "g", Name: "组", NodeIDs: []string{"missing"}}},
		{valid, valid},
		{valid, {ID: "other", Name: "二", NodeIDs: []string{"a"}}},
	} {
		if !errors.Is(validateGroups(groups, nodes), ErrInvalidGroups) {
			t.Fatalf("应拒绝非法分组: %+v", groups)
		}
	}
	if err := validateGroups([]GroupDTO{valid}, nodes); err != nil {
		t.Fatal(err)
	}
}

func TestVideoSnapshotPreviewDoesNotMutateStoredPrompt(t *testing.T) {
	prompt := strings.Repeat("生成时提示词", 10000)
	state := NodeRunDTO{Output: "视频产物", VideoSnapshot: &VideoSnapshotDTO{Prompt: prompt, Model: "h3", Params: VideoParamsDTO{DurationSec: 5}}}
	preview := previewState(state)
	if !preview.SnapshotTruncated || preview.VideoSnapshot.Prompt != "" || preview.VideoSnapshot.Params.DurationSec != 5 {
		t.Fatal("列表应隐藏提示词全文并保留参数")
	}
	if state.VideoSnapshot.Prompt != prompt || state.SnapshotTruncated {
		t.Fatal("预览不可修改持久化快照")
	}
}

func TestInputSnapshotPreviewPreservesStoredPrompt(t *testing.T) {
	state := NodeRunDTO{GenerationID: "run:node", InputSnapshot: &InputSnapshotDTO{Prompt: "完整生成输入", Model: "model"}}
	preview := previewState(state)
	if !preview.SnapshotTruncated || preview.InputSnapshot.Prompt != "" || preview.GenerationID != "run:node" {
		t.Fatal(preview)
	}
	if state.InputSnapshot.Prompt != "完整生成输入" {
		t.Fatal("preview mutated original snapshot")
	}
}
