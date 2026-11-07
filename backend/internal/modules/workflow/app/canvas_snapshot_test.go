package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestCanvasSnapshotKeepsDraftAndRestoresHistoryOnSave(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "大画布")
	if err != nil {
		t.Fatal(err)
	}
	f, err := s.repo.Load(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	prompt := "当前草稿\n\n  缩进\t特殊字符\\n"
	for i := range 100 {
		n := NodeDTO{ID: fmt.Sprintf("img-%d", i), Title: "人物", Role: roleImage, Image: &ImageConfigDTO{Prompt: &prompt}}
		for j := range 10 {
			v := ImageVersionDTO{ID: fmt.Sprintf("v-%d-%d", i, j), Source: "generated", Attachment: AttachmentDTO{AssetID: fmt.Sprintf("a-%d-%d", i, j), Name: "人物.png", Kind: "img", Mime: "image/png"}, Prompt: strings.Repeat("历史正文\n", 1000), Model: "model", Params: &ImageConfigDTO{Resolution: "2K"}, References: []AttachmentDTO{{AssetID: "ref", Kind: "img", Name: "参考.png"}}}
			n.ImageHistory = append(n.ImageHistory, v)
		}
		n.ImageCurrentID = n.ImageHistory[9].ID
		n.Attachments = []AttachmentDTO{n.ImageHistory[9].Attachment}
		f.Workflow.Nodes = append(f.Workflow.Nodes, n)
	}
	if err := s.repo.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	before, err := s.Get(ctx, f.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	preview, err := s.GetCanvas(ctx, f.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !preview.HistoryIndexed || len(preview.Workflow.Nodes) != 100 {
		t.Fatal("缺少完整版本索引")
	}
	for _, node := range preview.Workflow.Nodes {
		if *node.Image.Prompt != prompt || len(node.ImageHistory) != 10 || node.ImageCurrentID != node.ImageHistory[9].ID {
			t.Fatal("草稿、数量或当前版本丢失")
		}
		for _, v := range node.ImageHistory {
			if !v.SnapshotTruncated || v.Prompt != "" || v.Params != nil || len(v.References) != 0 {
				t.Fatal("历史快照未精简")
			}
		}
	}
	fullJSON, _ := json.Marshal(before)
	slimJSON, _ := json.Marshal(preview)
	if len(slimJSON) > len(fullJSON)/5 {
		t.Fatalf("摘要体积未显著减少: %d / %d", len(slimJSON), len(fullJSON))
	}
	t.Logf("100 张图片、每张 10 版：完整 %d bytes，首屏 %d bytes", len(fullJSON), len(slimJSON))
	preview.Workflow.Nodes[0].Title = "改名"
	preview.Workflow.Nodes[0].X = 100
	copyNode := preview.Workflow.Nodes[0]
	copyNode.ID = "copy"
	preview.Workflow.Nodes = append(preview.Workflow.Nodes, copyNode)
	if err := s.Save(ctx, f.Workflow.ID, SaveReq{Name: "改名画布", Nodes: preview.Workflow.Nodes}); err != nil {
		t.Fatal(err)
	}
	after, err := s.Get(ctx, f.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	for i, node := range after.Workflow.Nodes {
		source := i
		if source == 100 {
			source = 0
		}
		if !reflect.DeepEqual(node.ImageHistory, before.Workflow.Nodes[source].ImageHistory) || *node.Image.Prompt != prompt {
			t.Fatalf("保存摘要覆盖原文，节点 %d", i)
		}
	}
	result, err := s.ResultDetail(ctx, f.Workflow.ID, "img-0", "v-0-0")
	if err != nil || len(result.ImageHistory) != 1 || !reflect.DeepEqual(result.ImageHistory[0], before.Workflow.Nodes[0].ImageHistory[0]) {
		t.Fatal("单版本详情不完整", err)
	}
	for _, pair := range [][2]string{{"img-1", "v-0-0"}, {"missing", "v-0-0"}, {"img-0", "missing"}} {
		if _, err := s.ResultDetail(ctx, f.Workflow.ID, pair[0], pair[1]); !errors.Is(err, ErrRunNotFound) {
			t.Fatal("结果必须属于指定节点", err)
		}
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 999})
	if _, err := s.GetCanvas(other, f.Workflow.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("画布越权", err)
	}
	if _, err := s.ResultDetail(other, f.Workflow.ID, "img-0", "v-0-0"); !errors.Is(err, ErrNotFound) {
		t.Fatal("详情越权", err)
	}
	if _, err := s.GetCanvas(context.Background(), f.Workflow.ID); err == nil {
		t.Fatal("匿名可读取")
	}
}

func TestCanvasSnapshotRejectsUnknownOrChangedImage(t *testing.T) {
	stored := []NodeDTO{{ID: "node", ImageHistory: []ImageVersionDTO{{ID: "version", Attachment: AttachmentDTO{AssetID: "asset"}, Prompt: "不可丢失"}}}}
	for _, version := range []ImageVersionDTO{
		{ID: "unknown", Attachment: AttachmentDTO{AssetID: "asset"}, SnapshotTruncated: true},
		{ID: "version", Attachment: AttachmentDTO{AssetID: "wrong"}, SnapshotTruncated: true},
	} {
		if err := restoreImageSnapshots([]NodeDTO{{ImageHistory: []ImageVersionDTO{version}}}, stored); !errors.Is(err, ErrInvalidImage) {
			t.Fatal("不应恢复不匹配的快照", err)
		}
	}
	if stored[0].ImageHistory[0].Prompt != "不可丢失" {
		t.Fatal("失败修改了存储")
	}
}

func TestResultDetailUsesEditedTextAndDoesNotReadAnotherResult(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	d, err := s.Create(ctx, "文字画布")
	if err != nil {
		t.Fatal(err)
	}
	f, err := s.repo.Load(ctx, d.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes = []NodeDTO{{ID: "text", ResultHistory: []NodeResultDTO{{ID: "old", RunID: "run", State: NodeRunDTO{Status: "done", Output: "编辑后的完整正文\n\n特殊字符", GenerationID: "old"}}, {ID: "other", State: NodeRunDTO{Status: "done", Output: "其他版本"}}}}}
	if err := s.repo.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	r, err := s.ResultDetail(ctx, d.Workflow.ID, "text", "old")
	if err != nil || len(r.ResultHistory) != 1 || r.ResultHistory[0].State.Output != f.Workflow.Nodes[0].ResultHistory[0].State.Output {
		t.Fatal("未返回持久化编辑版本", err)
	}
}
