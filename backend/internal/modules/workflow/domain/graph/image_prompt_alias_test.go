package graph

import (
	"backend/internal/modules/workflow/domain"
	"testing"
)

func TestImagePromptSharedHistoryAliasRequiresExplicitIdentity(t *testing.T) {
	refs := []domain.AttachmentDTO{{AssetID: "current-a", Name: "同名", Kind: "img"}, {AssetID: "current-b", Name: "同名", Kind: "img"}}
	wf := domain.WorkflowDTO{Edges: []domain.EdgeDTO{{From: "a", To: "target"}, {From: "b", To: "target"}}}
	for i, id := range []string{"a", "b"} {
		wf.Nodes = append(wf.Nodes, domain.NodeDTO{ID: id, Role: "image", Attachments: []domain.AttachmentDTO{refs[i]}, ImageHistory: []domain.ImageVersionDTO{{ID: "old-" + id, Attachment: domain.AttachmentDTO{AssetID: "shared-history", Kind: "img"}}}})
	}
	if _, err := ResolveImagePrompt("{{参考图:shared-history}}", refs, wf, "target"); err == nil {
		t.Fatal("历史资产存在多个来源，不能随边顺序取最后一张")
	}
	got, err := ResolveImagePrompt("{{图片:b:同名}} {{参考图:current-a}}", refs, wf, "target")
	if err != nil || got != "第2张参考图 第1张参考图" {
		t.Fatalf("明确节点和资产的同名引用必须准确: %q %v", got, err)
	}
}
