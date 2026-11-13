package app

import (
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

func TestBrowserNativePromptPreservesIdentityAndLiteralLabels(t *testing.T) {
	s := newTestService(t)
	imageData := videoReferenceImageFixture(t, "png")
	s.assets = browserLargeImages{imageData, len(imageData)}
	n := NodeDTO{ID: "v", Role: roleVideo, Model: "browser:one:seedance-2.0-fast", Video: &VideoParamsDTO{Mode: "omni"},
		Instructions: "保持{{参考图:a}}外观", Instr: "手写【图片1】不是引用", Input: "😀{{图片:source:旧名字}}\n{{参考图:a}}再次出现",
		Attachments: []AttachmentDTO{{AssetID: "a", Kind: "img", Name: "同名.png"}}}
	nodes := map[string]NodeDTO{"source": {ID: "source", Role: roleImage, Attachments: []AttachmentDTO{{AssetID: "b", Kind: "img", Name: "同名.png"}}}}
	req := taskRequest(n, "run")
	req.Input = n.Input
	if err := s.prepareVideoReferences(testWorkflowContext(), n, nil, nodes, &req); err != nil {
		t.Fatal(err)
	}
	parts := browserPromptParts(req)
	var ids []string
	var text strings.Builder
	for _, part := range parts {
		if part.AssetID != "" {
			ids = append(ids, part.AssetID)
		} else {
			text.WriteString(part.Text)
		}
	}
	if strings.Join(ids, ",") != "a,b,a" || !strings.Contains(text.String(), "手写【图片1】不是引用") || !strings.Contains(text.String(), "😀\n") || strings.Contains(text.String(), "\ue000") {
		t.Fatalf("unexpected native prompt: %#v", parts)
	}
	if req.Input != "😀【图片2】\n【图片1】再次出现" || len(req.Images[0].SHA256) != 64 {
		t.Fatal("legacy prompt or version changed", req.Input)
	}
}

func TestBrowserNativeModeNegotiatedOnceAndVersionPinned(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	imageData := videoReferenceImageFixture(t, "png")
	s.assets = browserLargeImages{imageData, len(imageData)}
	detail, _ := s.Create(ctx, "native references")
	n := NodeDTO{ID: "v", Role: roleVideo, Title: "native", Model: "browser:" + device + ":seedance-2.0-fast", Input: "{{参考图:a}}走路", Attachments: []AttachmentDTO{{AssetID: "a", Name: "a.png", Kind: "img"}}, Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "native", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	id, err := s.StartRun(ctx, detail.Workflow.ID, n.ID, "single")
	if err != nil {
		t.Fatal(err)
	}
	capable := domain.WithBrowserNativeReferences(ctx)
	j, err := s.ClaimBrowserVideo(capable, token)
	if err != nil || j == nil || j.ReferenceMode != "canvas-v1" || len(j.PromptParts) == 0 {
		t.Fatal(j, err)
	}
	if old, err := s.ClaimBrowserVideo(ctx, token); err == nil || old != nil {
		t.Fatal("old extension accepted native job")
	}
	if _, _, _, err := s.BrowserReference(ctx, token, id, "a"); err != nil {
		t.Fatal(err)
	}
	changed := append([]byte(nil), imageData...)
	changed[len(changed)-1] ^= 1
	s.assets = browserLargeImages{changed, len(changed)}
	if _, _, _, err := s.BrowserReference(ctx, token, id, "a"); err == nil {
		t.Fatal("same-size changed bytes accepted")
	}
	state, _ := s.browserVideos.Load(ctx, 1)
	// Simulate a job already claimed by an older extension. An upgrade cannot
	// reinterpret its upload checkpoints or plain prompt as native references.
	for i := range state.Jobs {
		if state.Jobs[i].ID == id {
			state.Jobs[i].ReferenceMode = ""
		}
	}
	if err := s.saveBrowserState(ctx, 1, state); err != nil {
		t.Fatal(err)
	}
	legacy, err := s.ClaimBrowserVideo(capable, token)
	if err != nil || legacy.ReferenceMode != "" {
		t.Fatal("preparing legacy job upgraded", legacy, err)
	}
}
