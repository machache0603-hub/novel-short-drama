package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"unicode/utf16"

	"backend/internal/modules/workflow/domain"
	imagegen "backend/internal/modules/workflow/internal/task/image"
)

func TestReferenceImageSnapshotNameUsesContentAndSafeUserTitle(t *testing.T) {
	for _, test := range []struct{ title, format, want string }{
		{"101", "png", "101.png"},
		{"人物 林昭", "jpeg", "人物 林昭.jpg"},
		{"营地.png", "jpeg", "营地.jpg"},
		{"人物:林昭/正面\\*?", "webp", "人物_林昭_正面___.webp"},
	} {
		t.Run(test.title, func(t *testing.T) {
			file := AssetFile{Name: "资产原名.png", Mime: "image/png", Data: videoReferenceImageFixture(t, test.format)}
			before := file
			if got := imageReferenceSnapshotName(test.title, file); got != test.want {
				t.Fatalf("参考名=%q，期望=%q", got, test.want)
			}
			if !reflect.DeepEqual(file, before) {
				t.Fatal("命名修改资产或字节")
			}
		})
	}
	file := AssetFile{Name: "资产原名.png", Mime: "image/png", Data: testPNG("name")}
	if got := imageReferenceSnapshotName("", file); got != "资产原名.png" {
		t.Fatal("空名未兼容原文件名", got)
	}
	name := imageReferenceSnapshotName(strings.Repeat("长名😀", 150), file)
	if len(utf16.Encode([]rune(name))) > 255 || !strings.HasSuffix(name, ".png") {
		t.Fatal("超长名字没有保留合法后缀", name)
	}
}

func TestNamedImageReferenceSourceLeavesNonImageMediaUnchanged(t *testing.T) {
	for _, role := range []string{"", "input"} {
		t.Run(role, func(t *testing.T) {
			source := NodeDTO{ID: "linked", Role: role, MediaDisplayOnly: true, Title: "旧媒体上下文", ImageCurrentID: "unused",
				Attachments: []AttachmentDTO{{AssetID: "clip", Name: "clip.mp4", Kind: "video"}, {AssetID: "picture", Name: "same.png", Kind: "img"}}}
			got, err := namedImageReferenceSource(source)
			if err != nil || !reflect.DeepEqual(got, source) {
				t.Fatal("图片命名改变或校验了非图片媒体契约", got, err)
			}
		})
	}
}

func TestNamedVideoReferencesWithoutImagesLeaveCallerGraphUntouched(t *testing.T) {
	s := newTestService(t)
	nodes := map[string]NodeDTO{}
	for i := range 180 {
		id := fmt.Sprint(i)
		nodes[id] = NodeDTO{ID: id, Role: roleImage, ImageCurrentID: "missing", Title: "无关图片"}
	}
	nodes["text"] = NodeDTO{ID: "text", Role: "input", IO: true, Input: "当前文字"}
	before, err := json.Marshal(nodes)
	if err != nil {
		t.Fatal(err)
	}
	node := NodeDTO{ID: "video", Role: roleVideo, Video: &VideoParamsDTO{Mode: "text"}}
	req := taskRequest(node, "no-images")
	req.Input = "只有文字"
	if err := s.prepareVideoReferences(testWorkflowContext(), node, []string{"text"}, nodes, &req); err != nil || len(req.Images) != 0 || req.Input != "只有文字" {
		t.Fatal("无图请求触碰了无关图片或调用方输入", req, err)
	}
	after, err := json.Marshal(nodes)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("无图请求改写了调用方节点表", err)
	}
}

func namedReferenceSourceForTest(id, title, current, assetA, assetB string) NodeDTO {
	a := AttachmentDTO{AssetID: assetA, Name: "同名.png", Kind: "img"}
	b := AttachmentDTO{AssetID: assetB, Name: "同名.png", Kind: "img"}
	return NodeDTO{ID: id, Title: title, Role: roleImage, ImageCurrentID: current, Attachments: []AttachmentDTO{a},
		ImageHistory: []ImageVersionDTO{{ID: "A", Source: "asset", Attachment: a}, {ID: "B", Source: "asset", Attachment: b}}}
}

func referenceModelsForTest() map[string]string {
	return map[string]string{"API": "test-video", "DB1": "browser:pool:seedance-2.0-fast", "DB2": "browser:fixture:seedance-2.0-fast", "DB3": "canvas-protocol:electron-fixture:seedance-2.0-fast", "DB4": "canvas-protocol:chrome-fixture:seedance-2.0-fast"}
}

func TestNamedVideoReferencesUseSelectedBAndNeverMutateHistory(t *testing.T) {
	for channel, model := range referenceModelsForTest() {
		t.Run(channel, func(t *testing.T) {
			s := newTestService(t)
			a, b := testPNG("assetA"), testPNG("assetB")
			s.assets = &externalTestAssets{files: map[string]AssetFile{"assetA": {Name: "旧原图.png", Mime: "image/png", Data: a}, "assetB": {Name: "新原图.png", Mime: "image/png", Data: b}}}
			source := namedReferenceSourceForTest("picture", "101", "B", "assetA", "assetB")
			before, _ := json.Marshal(source)
			node := NodeDTO{ID: "video", Role: roleVideo, Model: model, Video: &VideoParamsDTO{Mode: "omni"}}
			req := taskRequest(node, "named-reference")
			req.Input = "使用{{图片:picture:历史第一张名字.png}}"
			ctx := context.WithValue(testWorkflowContext(), nodeVideoReferenceSnapshotKey{}, true)
			if err := s.prepareVideoReferences(ctx, node, []string{"picture"}, map[string]NodeDTO{"picture": source}, &req); err != nil {
				t.Fatal(err)
			}
			if len(req.Images) != 1 || req.Images[0].AssetID != "assetB" || req.Images[0].Name != "101.png" || req.Images[0].SHA256 != fmt.Sprintf("%x", sha256.Sum256(b)) {
				t.Fatal("未采用当前B或用户命名", req.Images)
			}
			after, _ := json.Marshal(source)
			if !bytes.Equal(before, after) {
				t.Fatal("来源历史或附件被命名流程覆盖")
			}
		})
	}
}

func TestNamedVideoReferencesRejectUnknownOrAmbiguousSelection(t *testing.T) {
	for _, current := range []string{"", "missing"} {
		t.Run(current, func(t *testing.T) {
			s := newTestService(t)
			source := namedReferenceSourceForTest("picture", "来源", current, "assetA", "assetB")
			node := NodeDTO{ID: "video", Role: roleVideo, Video: &VideoParamsDTO{Mode: "omni"}}
			req := taskRequest(node, "invalid-current")
			if err := s.prepareVideoReferences(testWorkflowContext(), node, []string{"picture"}, map[string]NodeDTO{"picture": source}, &req); domain.ImageInternalReason(err) != "current_missing" || len(req.Images) != 0 {
				t.Fatal("多版本没有明确选择时回退到了第一张", req.Images, err)
			}
		})
	}
}

func TestNamedVideoReferencesRejectDuplicateLegacyNamesButKeepStableIdentity(t *testing.T) {
	for channel, model := range referenceModelsForTest() {
		t.Run(channel, func(t *testing.T) {
			s := newTestService(t)
			s.assets = &externalTestAssets{files: map[string]AssetFile{"assetA": {Mime: "image/png", Data: testPNG("A")}, "assetB": {Mime: "image/png", Data: testPNG("B")}}}
			node := NodeDTO{ID: "video", Role: roleVideo, Model: model, Video: &VideoParamsDTO{Mode: "omni"}, Attachments: []AttachmentDTO{{AssetID: "assetA", Name: "同名.png", Kind: "img"}, {AssetID: "assetB", Name: "同名.png", Kind: "img"}}}
			req := taskRequest(node, "duplicate-legacy")
			req.Input = "{{附件:同名.png}}"
			if err := s.prepareVideoReferences(testWorkflowContext(), node, nil, nil, &req); err == nil || !strings.Contains(err.Error(), "重名") {
				t.Fatal("同名不同图仍按首项绑定", err)
			}
			req = taskRequest(node, "stable-assets")
			req.Input = "{{参考图:assetA}}和{{参考图:assetB}}"
			if err := s.prepareVideoReferences(testWorkflowContext(), node, nil, nil, &req); err != nil || len(req.Images) != 2 || req.Images[0].AssetID != "assetA" || req.Images[1].AssetID != "assetB" {
				t.Fatal("同名破坏稳定资产引用", req.Images, err)
			}
		})
	}
}

func TestNamedVideoReferencesKeepExplicitFixedAsset(t *testing.T) {
	s := newTestService(t)
	s.assets = &externalTestAssets{files: map[string]AssetFile{"assetA": {Mime: "image/png", Data: testPNG("A")}, "assetB": {Mime: "image/png", Data: testPNG("B")}}}
	source := namedReferenceSourceForTest("picture", "改名后的当前图", "B", "assetA", "assetB")
	node := NodeDTO{ID: "video", Role: roleVideo, Video: &VideoParamsDTO{Mode: "omni"}, Attachments: []AttachmentDTO{{AssetID: "assetA", Name: "固定原图.png", Kind: "img"}}}
	req := taskRequest(node, "fixed-assets")
	req.Input = "{{参考图:assetA}}"
	if err := s.prepareVideoReferences(testWorkflowContext(), node, []string{"picture"}, map[string]NodeDTO{"picture": source}, &req); err != nil || len(req.Images) != 2 || req.Images[0].AssetID != "assetA" || req.Images[0].Name != "固定原图.png" || req.Images[1].AssetID != "assetB" || req.Images[1].Name != "改名后的当前图.png" || req.Input != "【图片1】" {
		t.Fatal("固定原图被当前版本或标题替换", req.Images, req.Input, err)
	}
}

func TestNamedVideoReferencesSameTitlesRemainSeparateByNodeIdentity(t *testing.T) {
	for channel, model := range referenceModelsForTest() {
		t.Run(channel, func(t *testing.T) {
			s := newTestService(t)
			s.assets = &externalTestAssets{files: map[string]AssetFile{"assetA": {Mime: "image/png", Data: testPNG("A")}, "assetB": {Mime: "image/png", Data: testPNG("B")}}}
			nodes := map[string]NodeDTO{"one": namedReferenceSourceForTest("one", "同名", "B", "oldA", "assetA"), "two": namedReferenceSourceForTest("two", "同名", "B", "oldB", "assetB")}
			node := NodeDTO{ID: "video", Role: roleVideo, Model: model, Video: &VideoParamsDTO{Mode: "omni"}}
			req := taskRequest(node, "same-titles")
			req.Input = "{{附件:同名}}"
			if err := s.prepareVideoReferences(testWorkflowContext(), node, []string{"one", "two"}, nodes, &req); err == nil || !strings.Contains(err.Error(), "重名") {
				t.Fatal("同名块的名称引用未拒绝歧义", err)
			}
			req = taskRequest(node, "separate-node-identities")
			req.Input = "{{图片:one:旧名}}和{{图片:two:旧名}}"
			if err := s.prepareVideoReferences(testWorkflowContext(), node, []string{"one", "two"}, nodes, &req); err != nil || len(req.Images) != 2 || req.Images[0].AssetID != "assetA" || req.Images[1].AssetID != "assetB" || req.Images[0].Name != "同名.png" || req.Images[1].Name != "同名.png" {
				t.Fatal("同名块的稳定节点引用被合并或换图", req.Images, err)
			}
		})
	}
}

func TestNamedImageReferencesNormalAndIndependentFreezeSelectedBytesAndNames(t *testing.T) {
	for _, independent := range []bool{false, true} {
		t.Run(fmt.Sprint(independent), func(t *testing.T) {
			s, captured, _ := imageSubmissionService(t)
			ctx := testWorkflowContext()
			source := namedReferenceSourceForTest("source", "人物:林昭/正面", "B", "assetA", "assetB")
			target := imageTarget("target", "采用{{图片:source:旧文件名.png}}和{{参考图:fixed}}")
			target.Image.References = []AttachmentDTO{{AssetID: "fixed", Name: "固定原图.png", Kind: "img"}}
			wf := seedWorkflow(t, s, []NodeDTO{source, target}, []EdgeDTO{{From: "source", To: "target"}})
			if independent {
				value, err := s.SubmitNodeImage(ctx, wf, "target", imageRequest(t, s, wf, "named_image_current_123456", target))
				if err != nil || value.Status != "accepted" {
					t.Fatal(value, err)
				}
			} else if err := s.GenerateImage(ctx, wf, "target"); err != nil {
				t.Fatal(err)
			}
			node := waitImageState(t, s, wf, "target", "succeeded")
			captured.mu.Lock()
			requests := append([]imagegen.RequestDTO(nil), captured.requests...)
			captured.mu.Unlock()
			if len(requests) != 1 || len(requests[0].References) != 2 || requests[0].References[0].Name != "固定原图.png" || requests[0].References[1].Name != "人物_林昭_正面.png" || testPNGOwner(requests[0].References[0].Data) != "fixed" || testPNGOwner(requests[0].References[1].Data) != "assetB" {
				t.Fatal("新任务未冻结固定原图及当前B的真实字节/命名", requests)
			}
			snapshot := node.ImageHistory[len(node.ImageHistory)-1]
			if len(snapshot.References) != 2 || snapshot.References[1].AssetID != "assetB" || snapshot.References[1].Name != "人物_林昭_正面.png" {
				t.Fatal("历史未保留实际采用的参考快照", snapshot.References)
			}
			stored, err := s.repo.(nodeSubmissionRepository).LoadNodeDraft(ctx, wf, "source")
			if err != nil || stored.Node.ImageCurrentID != "B" || stored.Node.ImageHistory[0].Attachment.AssetID != "assetA" || stored.Node.ImageHistory[0].Attachment.Name != "同名.png" || stored.Node.ImageHistory[1].Attachment.Name != "同名.png" {
				t.Fatal("命名改写了源历史", stored.Node, err)
			}
		})
	}
}

func TestNamedImageReferencesNormalAndIndependentRejectUnknownSelection(t *testing.T) {
	for _, independent := range []bool{false, true} {
		for _, current := range []string{"", "missing"} {
			t.Run(fmt.Sprintf("%t/%s", independent, current), func(t *testing.T) {
				s, captured, _ := imageSubmissionService(t)
				source := namedReferenceSourceForTest("source", "不能猜测", current, "assetA", "assetB")
				target := imageTarget("target", "当前图片")
				wf := seedWorkflow(t, s, []NodeDTO{source, target}, []EdgeDTO{{From: "source", To: "target"}})
				if independent {
					value, err := s.SubmitNodeImage(testWorkflowContext(), wf, "target", imageRequest(t, s, wf, "unknown_named_image_123456", target))
					if err != nil || value.Status != "failed" {
						t.Fatal("独立图片受理了未知采用版本", value, err)
					}
				} else if err := s.GenerateImage(testWorkflowContext(), wf, "target"); domain.ImageInternalReason(err) != "current_missing" {
					t.Fatal("普通图片未明确拒绝未知采用版本", err)
				}
				if captured.calls.Load() != 0 {
					t.Fatal("未知当前版本仍生成或取了第一张")
				}
			})
		}
	}
}

func TestNamedIndependentImageProtectedDraftUsesRenamedTargetAndSource(t *testing.T) {
	s, captured, _ := imageSubmissionService(t)
	ctx := testWorkflowContext()
	source := namedReferenceSourceForTest("source", "旧参考名", "B", "assetA", "assetB")
	target := imageTarget("target", "使用{{图片:source:旧参考名}}")
	target.Title = "旧成品名"
	wf := seedWorkflow(t, s, []NodeDTO{source, target}, []EdgeDTO{{From: "source", To: "target"}})
	repo := s.repo.(nodeImageRepository)
	original, err := repo.LoadNodeDraft(ctx, wf, "target")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CommitNodeImageDrafts(ctx, wf, []domain.NodeDraftPatch{{Node: original.Node, BaseRevision: original.Node.TaskRevision}}, original.Edges, "target"); err != nil {
		t.Fatal(err)
	}
	original, err = repo.LoadNodeDraft(ctx, wf, "target")
	if err != nil {
		t.Fatal(err)
	}
	input, err := repo.LoadNodeDraft(ctx, wf, "source")
	if err != nil {
		t.Fatal(err)
	}
	original.Node.Title, original.Node.TitleSource = "新成品102", "user"
	input.Node.Title, input.Node.TitleSource = "新参考101", "user"
	request := domain.NodeImageSubmissionRequest{SubmissionID: "renamed_protected_image_1234", Node: original.Node, BaseRevision: original.Node.TaskRevision, Inputs: []domain.NodeVideoInputDraft{{Node: input.Node, BaseRevision: input.Node.TaskRevision}}}
	value, err := s.SubmitNodeImage(ctx, wf, "target", request)
	if err != nil || value.Status != "accepted" {
		t.Fatal(value, err)
	}
	node := waitImageState(t, s, wf, "target", "succeeded")
	captured.mu.Lock()
	requests := append([]imagegen.RequestDTO(nil), captured.requests...)
	captured.mu.Unlock()
	if len(requests) != 1 || len(requests[0].References) != 1 || requests[0].References[0].Name != "新参考101.png" || testPNGOwner(requests[0].References[0].Data) != "assetB" {
		t.Fatal("已有保护目标未采用新参考标题及当前B", requests)
	}
	version := node.ImageHistory[len(node.ImageHistory)-1]
	if node.Title != "新成品102" || node.TitleSource != "user" || version.Attachment.Name != "新成品102.png" || version.References[0].Name != "新参考101.png" {
		t.Fatal("新成品或参考快照仍使用旧标题", node, version)
	}
}

func TestNamedIndependentVideoProtectedDraftUsesRenamedTargetAndSource(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, ctx, token, device := canvasFixture(t, runtime)
			if _, err := s.ClaimCanvasVideo(domain.WithCanvasClient(context.Background(), "0.1.14", 1), token); err != nil {
				t.Fatal(err)
			}
			wf, nodes := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
			nodes[0].Video.Mode = "omni"
			source := namedReferenceSourceForTest("picture", "旧参考名", "B", "assetA", "assetB")
			nodes = append(nodes, source)
			if err := s.Save(ctx, wf, SaveReq{Name: "改名视频", Nodes: nodes, Edges: []EdgeDTO{{From: "picture", To: "82"}}}); err != nil {
				t.Fatal(err)
			}
			b := testPNG("renamedB")
			s.assets = &externalTestAssets{files: map[string]AssetFile{"assetA": {Mime: "image/png", Data: testPNG("oldA")}, "assetB": {Mime: "image/png", Data: b}}}
			repo := s.repo.(nodeSubmissionRepository)
			target, err := repo.LoadNodeDraft(ctx, wf, "82")
			if err != nil {
				t.Fatal(err)
			}
			if _, err := repo.CommitNodeDrafts(ctx, wf, []domain.NodeDraftPatch{{Node: target.Node, BaseRevision: target.Node.TaskRevision}}, target.Edges, "82"); err != nil {
				t.Fatal(err)
			}
			req := nodeSubmissionRequest(t, s, ctx, wf, "82", "renamed_protected_video_1234")
			req.Node.Title, req.Node.TitleSource = "新视频102", "user"
			input, err := repo.LoadNodeDraft(ctx, wf, "picture")
			if err != nil {
				t.Fatal(err)
			}
			input.Node.Title, input.Node.TitleSource = "新参考101", "user"
			req.Inputs = []domain.NodeVideoInputDraft{{Node: input.Node, BaseRevision: input.Node.TaskRevision}}
			req.Edges = target.Edges
			value, err := s.SubmitNodeVideo(ctx, wf, "82", req)
			if err != nil || value.Status != "accepted" {
				t.Fatal(value, err)
			}
			state, err := s.canvasVideos.Load(ctx, 1)
			if err != nil || len(state.Jobs) != 1 || state.Jobs[0].Title != "新视频102" || len(state.Jobs[0].References) != 1 || state.Jobs[0].References[0].AssetID != "assetB" || state.Jobs[0].References[0].Name != "新参考101.png" || state.Jobs[0].References[0].SHA256 != fmt.Sprintf("%x", sha256.Sum256(b)) {
				t.Fatal("已保护视频未冻结新标题和当前B", state.Jobs, err)
			}
		})
	}
}
