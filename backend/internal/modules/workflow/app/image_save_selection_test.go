package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func savedSelectionFixture(t *testing.T, s *service) (string, NodeDTO) {
	t.Helper()
	ctx := testWorkflowContext()
	d, err := s.Create(ctx, "版本恢复")
	if err != nil {
		t.Fatal(err)
	}
	n := orphanImageFixture()
	n.ImageCurrentID = n.ImageHistory[0].ID
	n.Attachments = []AttachmentDTO{n.ImageHistory[0].Attachment}
	f, _ := s.loadDefinition(ctx, d.Workflow.ID)
	f.Workflow.Nodes = []NodeDTO{n}
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	return d.Workflow.ID, n
}

func TestCanvasSaveRepairsOnlyAuthoritativeImageSelection(t *testing.T) {
	for _, mode := range []string{"missing-current", "missing-history", "valid-old-selection", "already-repaired"} {
		t.Run(mode, func(t *testing.T) {
			s := newTestService(t)
			ctx := testWorkflowContext()
			id, node := savedSelectionFixture(t, s)
			original := node.ImageHistory[0]
			if mode == "valid-old-selection" {
				f, _ := s.loadDefinition(ctx, id)
				second := original
				second.ID, second.Attachment.AssetID = "second", "second-asset"
				f.Workflow.Nodes[0].ImageHistory = append(f.Workflow.Nodes[0].ImageHistory, second)
				f.Workflow.Nodes[0].ImageCurrentID = second.ID
				if err := s.storeDefinition(ctx, f); err != nil {
					t.Fatal(err)
				}
				node.ImageHistory = []ImageVersionDTO{original, second}
			}
			if mode == "missing-current" {
				node.ImageCurrentID = ""
				node.Attachments = nil
			}
			if mode == "missing-history" {
				node.ImageHistory = nil
			}
			prompt := "保留当前编辑\n正文"
			node.Input, node.Title, node.X = prompt, "改名", 333
			node.Image = &ImageConfigDTO{Prompt: &prompt, Resolution: "2K", References: []AttachmentDTO{{AssetID: "reference", Kind: "img"}}}
			receipt, err := s.SaveCanvas(ctx, id, SaveReq{Name: "新名称", Nodes: []NodeDTO{node}})
			if err != nil {
				t.Fatal(err)
			}
			got, _ := s.loadDefinition(ctx, id)
			out := got.Workflow.Nodes[0]
			if out.ImageCurrentID != original.ID || out.Attachments[0].AssetID != original.Attachment.AssetID || out.Input != prompt || out.Title != node.Title || out.X != node.X || !reflect.DeepEqual(out.Image, node.Image) {
				t.Fatal("修复覆盖了选择或草稿", out)
			}
			if out.ImageHistory[0].Prompt != original.Prompt {
				t.Fatal("历史正文被覆盖")
			}
			want := mode == "missing-current" || mode == "missing-history"
			if (len(receipt.ImageRepairs) == 1) != want {
				t.Fatal("修复回执不准确", receipt)
			}
			if want && (receipt.ImageRepairs[0].NodeID != node.ID || !receipt.ImageRepairs[0].ImageHistory[0].SnapshotTruncated || receipt.ImageRepairs[0].ImageHistory[0].Prompt != "") {
				t.Fatal("回执必须仅包含版本关联与摘要")
			}
			if again, err := s.SaveCanvas(ctx, id, SaveReq{Name: "新名称", Nodes: got.Workflow.Nodes}); err != nil || len(again.ImageRepairs) != 0 {
				t.Fatal("不是幂等修复", err)
			}
		})
	}
}

func TestCanvasImageRepairRejectsConflictsAndIsolationViolations(t *testing.T) {
	for _, mode := range []string{"unknown-id", "asset-mismatch", "attachment-mismatch", "source-mismatch", "duplicate-history", "ambiguous", "other-node", "other-workflow", "other-user", "new-runtime", "changed-role", "removed"} {
		t.Run(mode, func(t *testing.T) {
			s := newTestService(t)
			ctx := testWorkflowContext()
			id, node := savedSelectionFixture(t, s)
			node.ImageCurrentID, node.Attachments = "", nil
			f, _ := s.loadDefinition(ctx, id)
			switch mode {
			case "unknown-id":
				node.ImageCurrentID = "unknown"
			case "asset-mismatch":
				node.ImageHistory[0].Attachment.AssetID = "other-asset"
			case "attachment-mismatch":
				node.Attachments = []AttachmentDTO{{AssetID: "different", Kind: "img"}}
			case "source-mismatch":
				node.ImageHistory[0].Source = "upload"
			case "duplicate-history":
				node.ImageHistory = append(node.ImageHistory, node.ImageHistory[0])
			case "ambiguous":
				other := f.Workflow.Nodes[0].ImageHistory[0]
				other.ID, other.Attachment.AssetID = "other", "other-asset"
				f.Workflow.Nodes[0].ImageHistory = append(f.Workflow.Nodes[0].ImageHistory, other)
				node.ImageHistory = append(node.ImageHistory, other)
			case "other-node":
				node.ID = "copied-node"
			case "other-workflow":
				other, _ := s.Create(ctx, "其他画布")
				id = other.Workflow.ID
				f, _ = s.loadDefinition(ctx, id)
			case "other-user":
				ctx = ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 99771})
			case "new-runtime":
				node.ImageGeneration = &ImageGenerationDTO{ID: "different-run", Status: "running"}
			case "changed-role":
				f.Workflow.Nodes[0].Role = "work"
			case "removed":
				f.DeletedNodeHistory = f.Workflow.Nodes
				f.Workflow.Nodes = nil
			}
			if mode != "other-user" {
				if err := s.storeDefinition(ctx, f); err != nil {
					t.Fatal(err)
				}
			}
			before, _ := s.loadDefinition(testWorkflowContext(), id)
			receipt, err := s.SaveCanvas(ctx, id, SaveReq{Name: "不得写入", Nodes: []NodeDTO{node}})
			if !errors.Is(err, ErrInvalidImage) || len(receipt.ImageRepairs) != 0 {
				t.Fatal("不应修复或返回其他画布数据", mode, err, receipt)
			}
			after, _ := s.loadDefinition(testWorkflowContext(), id)
			if !reflect.DeepEqual(before, after) {
				t.Fatal("失败保存改写持久化定义")
			}
		})
	}
}

func TestCanvasRepairFailureIsAtomicAndReportsNodeWithoutPrivateText(t *testing.T) {
	s := newTestService(t)
	enableUsage(t, s)
	ctx := testWorkflowContext()
	id, node := savedSelectionFixture(t, s)
	before, _ := s.loadDefinition(ctx, id)
	node.ImageCurrentID, node.Attachments = "", nil
	bad := NodeDTO{ID: "broken", Role: "image", ImageCurrentID: "unknown", Input: "不能进入使用记录的正文"}
	_, err := s.SaveCanvas(ctx, id, SaveReq{Name: "拒绝", Nodes: []NodeDTO{node, bad}})
	if !errors.Is(err, ErrInvalidImage) || err.Error() != ErrInvalidImage.Error() {
		t.Fatal("用户错误被修改", err)
	}
	after, _ := s.loadDefinition(ctx, id)
	if !reflect.DeepEqual(before, after) {
		t.Fatal("部分修复不能部分落盘")
	}
	d := domain.ImageStateDiagnostic(err)
	if d == nil || d.NodeID != bad.ID || d.Stage != "incoming" || !d.HasCurrent || d.CurrentInHistory {
		t.Fatal("缺少内部定位", d)
	}
	rows := usageList(t, s)
	if len(rows) != 1 || rows[0].NodeID != "" || rows[0].WalletTracked || rows[0].Usage != nil {
		t.Fatal("保存诊断污染了任务或费用字段", rows)
	}
	full, _ := s.usage.Get(ctx, rows[0].ID)
	found := false
	for _, event := range full.Events {
		if strings.Contains(event.Message, bad.Input) {
			t.Fatal("诊断包含正文")
		}
		found = found || strings.Contains(event.Message, "节点=broken；阶段=incoming；历史数=0；有当前版本=true；命中历史=false")
	}
	if !found {
		t.Fatal("管理员事件缺少诊断")
	}
}
