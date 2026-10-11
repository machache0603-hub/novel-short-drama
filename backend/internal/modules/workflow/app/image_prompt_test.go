package app

import (
	"strings"
	"testing"
)

func TestImagePromptReferencesFollowIdentity(t *testing.T) {
	refs := []AttachmentDTO{{AssetID: "own", Name: "同名.png", Kind: "img"}, {AssetID: "new", Name: "同名.png", Kind: "img"}}
	wf := WorkflowDTO{Nodes: []NodeDTO{{ID: "source", Role: roleImage, Attachments: []AttachmentDTO{refs[1]}, ImageHistory: []ImageVersionDTO{{Attachment: AttachmentDTO{AssetID: "old"}}}}}, Edges: []EdgeDTO{{From: "source", To: "target"}}}
	got, err := resolveImagePrompt("把{{图片:source:旧文件名.png}}和{{参考图:own}}融合，保留{{参考图:old}}的背景", refs, wf, "target")
	if err != nil || got != "把第2张参考图和第1张参考图融合，保留第2张参考图的背景" {
		t.Fatalf("%s %v", got, err)
	}
	swapped := []AttachmentDTO{refs[1], refs[0]}
	got, err = resolveImagePrompt("{{图片:source:旧.png}} {{参考图:own}}", swapped, wf, "target")
	if err != nil || got != "第1张参考图 第2张参考图" {
		t.Fatal("identity changed with order", got, err)
	}
	for _, prompt := range []string{"{{图片:disconnected:file.png}}", "{{参考图:missing}}", "{{附件:同名.png}}"} {
		if _, err := resolveImagePrompt(prompt, refs, wf, "target"); err == nil {
			t.Fatal("missing/ambiguous reference accepted")
		}
	}
	wf.Edges[0].Kind = "version"
	if _, err := resolveImagePrompt("{{图片:source:file.png}}", refs, wf, "target"); err == nil {
		t.Fatal("version edge consumed")
	}
	got, err = resolveImagePrompt("普通提示词", refs, wf, "target")
	if err != nil || strings.Contains(got, "{{") {
		t.Fatal(err)
	}
}
