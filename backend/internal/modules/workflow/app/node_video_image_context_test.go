package app

import (
	"bytes"
	"context"
	"image"
	"image/png"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

func nodeVideoImageSelectionFixture(t *testing.T, savedImage bool) (*service, context.Context, string, NodeDTO) {
	t.Helper()
	s, ctx, token, device := canvasFixture(t, "electron")
	if _, err := s.ClaimCanvasVideo(domain.WithCanvasClient(context.Background(), "0.1.14", 1), token); err != nil {
		t.Fatal(err)
	}
	wf, nodes := independentVideoCanvas(t, s, ctx, "canvas-protocol:"+device+":seedance-2.0-fast", 1)
	nodes[0].Video.Mode = "omni"
	a := AttachmentDTO{AssetID: "assetA", Name: "A.png", Kind: "img"}
	b := AttachmentDTO{AssetID: "assetB", Name: "B.png", Kind: "img"}
	picture := NodeDTO{ID: "picture", Role: roleImage, ImageCurrentID: "versionA", Attachments: []AttachmentDTO{a},
		ImageHistory: []ImageVersionDTO{{ID: "versionA", Attachment: a, Source: "asset"}, {ID: "versionB", Attachment: b, Source: "asset"}}}
	if savedImage {
		nodes = append(nodes, picture)
	}
	if err := s.Save(ctx, wf, SaveReq{Name: "图片选择", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	s.assets = &externalTestAssets{files: map[string]AssetFile{
		"assetA": {Name: "A.png", Mime: "image/png", Data: data.Bytes()},
		"assetB": {Name: "B.png", Mime: "image/png", Data: data.Bytes()},
	}}
	return s, ctx, wf, picture
}

func TestNodeVideoSubmissionUsesSelectedImageHistory(t *testing.T) {
	s, ctx, wf, _ := nodeVideoImageSelectionFixture(t, true)
	repo := s.repo.(nodeSubmissionRepository)
	input, err := repo.LoadNodeDraft(ctx, wf, "picture")
	if err != nil {
		t.Fatal(err)
	}
	draft := input.Node
	draft.ImageCurrentID, draft.ImageHistory = "versionB", nil
	// 过期附件投影不能覆盖已采用的持久版本。
	if draft.Attachments[0].AssetID != "assetA" {
		t.Fatal(draft.Attachments)
	}
	req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_image_selection_123456")
	req.Inputs = []domain.NodeVideoInputDraft{{Node: draft, BaseRevision: input.Node.TaskRevision}}
	req.Edges = []EdgeDTO{{From: "picture", To: "82"}}
	response, err := s.SubmitNodeVideo(ctx, wf, "82", req)
	if err != nil || response.Status != "accepted" {
		t.Fatal(response, err)
	}
	state, err := s.canvasVideos.Load(ctx, 1)
	if err != nil || len(state.Jobs) != 1 || len(state.Jobs[0].References) != 1 {
		t.Fatal(state.Jobs, err)
	}
	if got := state.Jobs[0].References[0].AssetID; got != "assetB" {
		t.Fatalf("ImageCurrentID=versionB but queued reference AssetID=%s", got)
	}
	saved, err := repo.LoadNodeDraft(ctx, wf, "picture")
	if err != nil || saved.Node.ImageCurrentID != "versionB" || saved.Node.Attachments[0].AssetID != "assetB" || len(saved.Node.ImageHistory) != 2 {
		t.Fatal(saved.Node, err)
	}
}

func TestNodeVideoSubmissionNewImageDraftRemainsValid(t *testing.T) {
	s, ctx, wf, picture := nodeVideoImageSelectionFixture(t, false)
	picture.ImageCurrentID, picture.ImageHistory = "local-upload-version", nil
	req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_new_image_draft_123456")
	req.Inputs = []domain.NodeVideoInputDraft{{Node: picture}}
	req.Edges = []EdgeDTO{{From: "picture", To: "82"}}
	response, err := s.SubmitNodeVideo(ctx, wf, "82", req)
	if err != nil || response.Status != "accepted" {
		t.Fatal(response, err)
	}
	saved, err := s.repo.(nodeSubmissionRepository).LoadNodeDraft(ctx, wf, "picture")
	if err != nil {
		t.Fatal(err)
	}
	if err = normalizeImageNodes([]NodeDTO{saved.Node}); err != nil {
		t.Fatalf("accepted source violates normal image invariant: %v", err)
	}
	if saved.Node.ImageCurrentID != picture.ImageCurrentID || len(saved.Node.ImageHistory) != 1 || saved.Node.ImageHistory[0].Source != "upload" || saved.Node.ImageHistory[0].Attachment.AssetID != "assetA" {
		t.Fatal(saved.Node)
	}
	// 后续普通保存仍须接受同一权威图片选择。
	canvas, err := s.GetCanvas(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	versions := map[string]string{}
	for _, node := range canvas.Workflow.Nodes {
		versions[node.ID] = node.TaskRevision
	}
	if err = s.Save(ctx, wf, SaveReq{Name: canvas.Workflow.Name, Nodes: canvas.Workflow.Nodes, Edges: canvas.Workflow.Edges, NodeVersions: versions}); err != nil {
		t.Fatal("new source blocks normal canvas save", err)
	}
}

func TestNodeVideoSubmissionRejectsUnknownImageSelection(t *testing.T) {
	s, ctx, wf, _ := nodeVideoImageSelectionFixture(t, true)
	repo := s.repo.(nodeSubmissionRepository)
	input, err := repo.LoadNodeDraft(ctx, wf, "picture")
	if err != nil {
		t.Fatal(err)
	}
	draft := input.Node
	draft.ImageCurrentID, draft.ImageHistory = "unknown-version", nil
	req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_unknown_image_123456")
	req.Inputs = []domain.NodeVideoInputDraft{{Node: draft, BaseRevision: input.Node.TaskRevision}}
	req.Edges = []EdgeDTO{{From: "picture", To: "82"}}
	if _, err = s.SubmitNodeVideo(ctx, wf, "82", req); domain.ImageInternalReason(err) != "current_missing" {
		t.Fatal("unknown selection was not rejected", err)
	}
	state, err := s.canvasVideos.Load(ctx, 1)
	if err != nil || len(state.Jobs) != 0 {
		t.Fatal("unknown selection created a job", state.Jobs, err)
	}
	saved, err := repo.LoadNodeDraft(ctx, wf, "picture")
	if err != nil || saved.Node.ImageCurrentID != "versionA" || len(saved.Node.ImageHistory) != 2 {
		t.Fatal("unknown selection changed persisted history", saved.Node, err)
	}
}

func TestNodeVideoContextNormalizesMediaWithoutMutatingSnapshot(t *testing.T) {
	s, ctx, _, picture := nodeVideoImageSelectionFixture(t, false)
	picture.ImageCurrentID = "versionB"
	node := NodeDTO{ID: "video", Role: roleVideo, Model: "canvas-protocol:device:seedance-2.0-fast", Input: "测试", Video: &VideoParamsDTO{Mode: "omni", DurationSec: 5, AspectRatio: "16:9"}}
	input := nodeVideoContext{WorkflowID: "wf", Node: node, Nodes: map[string]NodeDTO{"video": node, "picture": picture}, Edges: []EdgeDTO{{From: "picture", To: "video"}}}
	resolved, err := s.nodeVideoInput(ctx, domain.NodeTaskContext{WorkflowID: "wf", Node: node, Nodes: input.Nodes, Edges: input.Edges})
	if err != nil || resolved.Nodes["picture"].Attachments[0].AssetID != "assetB" {
		t.Fatal(resolved.Nodes, err)
	}
	prepared, err := s.prepareIndependentVideo(ctx, input, "cv_selected_image")
	if err != nil {
		t.Fatal(err)
	}
	defer prepared.release()
	if len(prepared.canvasReferences) != 1 || prepared.canvasReferences[0].AssetID != "assetB" {
		t.Fatal(prepared.canvasReferences)
	}
	states, err := resolveNodeVideoStates(resolved)
	if err != nil || nodeInputStateVersion(states) != nodeInputStateVersion(prepared.input.States) {
		t.Fatal("commit recheck and preparation use different image views", states, prepared.input.States, err)
	}
	if input.Nodes["picture"].Attachments[0].AssetID != "assetA" || input.Nodes["picture"].ImageCurrentID != "versionB" || len(input.Nodes["picture"].ImageHistory) != 2 {
		t.Fatal("normalization mutated the stored input snapshot", input.Nodes["picture"])
	}
	bad := picture
	bad.ImageCurrentID = "unknown-version"
	input.Nodes["picture"] = bad
	if _, err = s.nodeVideoInput(ctx, domain.NodeTaskContext{Node: node, Nodes: input.Nodes, Edges: input.Edges}); domain.ImageInternalReason(err) != "current_missing" {
		t.Fatal("input reconstruction guessed unknown image", err)
	}
	if _, err = s.prepareIndependentVideo(ctx, input, "cv_unknown_image"); domain.ImageInternalReason(err) != "current_missing" {
		t.Fatal("direct preparation guessed unknown image", err)
	}
}

func TestNodeVideoContextIgnoresSelectedTextOwnerImageDraft(t *testing.T) {
	s, ctx, _, owner := nodeVideoImageSelectionFixture(t, false)
	owner.ID, owner.ImageCurrentID = "owner", "missing-current-image"
	owner.ResultHistory = []NodeResultDTO{{ID: "old-text", State: NodeRunDTO{Status: "done", Output: "已采用的旧正文"}}}
	source := NodeDTO{ID: "source", Role: "work", ResultCurrentID: "old-text"}
	node := NodeDTO{ID: "video", Role: roleVideo, Model: "canvas-protocol:device:seedance-2.0-fast", Input: "未消费的本地正文{{图片:owner:A.png}}", Video: &VideoParamsDTO{Mode: "text", DurationSec: 5, AspectRatio: "16:9"}}
	input := nodeVideoContext{WorkflowID: "wf", Node: node, Nodes: map[string]NodeDTO{"video": node, "source": source, "owner": owner}, Edges: []EdgeDTO{{From: "source", To: "video"}}}
	resolved, err := s.nodeVideoInput(ctx, domain.NodeTaskContext{WorkflowID: "wf", Node: node, Nodes: input.Nodes, Edges: input.Edges})
	if err != nil {
		t.Fatal("selected text owner was treated as an image reference", err)
	}
	prepared, err := s.prepareIndependentVideo(ctx, resolved, "cv_text_owner")
	if err != nil {
		t.Fatal("unused current image draft blocked selected old text", err)
	}
	defer prepared.release()
	if len(prepared.canvasReferences) != 0 || !strings.Contains(prepared.prompt, "已采用的旧正文") || strings.Contains(prepared.prompt, "未消费的本地正文") {
		t.Fatal(prepared.prompt, prepared.canvasReferences)
	}
	// 实际指令使用同一所属节点的图片时，仍必须校验素材，
	// 不能套用仅借用历史文本输出时的规则。
	input.Node.Instructions = "{{图片:owner:A.png}}"
	if _, err = s.prepareIndependentVideo(ctx, input, "cv_consumed_owner"); domain.ImageInternalReason(err) != "current_missing" {
		t.Fatal("consumed owner image was not validated", err)
	}
}

func TestNodeVideoContextNormalizesExplicitImageReferences(t *testing.T) {
	for _, field := range []string{"instructions", "prompt", "body", "override", "selected-body"} {
		t.Run(field, func(t *testing.T) {
			s, ctx, _, picture := nodeVideoImageSelectionFixture(t, false)
			picture.ImageCurrentID = "versionB"
			node := NodeDTO{ID: "video", Role: roleVideo, Model: "canvas-protocol:device:seedance-2.0-fast", Input: "测试", Video: &VideoParamsDTO{Mode: "omni", DurationSec: 5, AspectRatio: "16:9"}}
			reference := "{{图片:picture:A.png}}"
			nodes := map[string]NodeDTO{"picture": picture}
			edges := []EdgeDTO{}
			switch field {
			case "instructions":
				node.Instructions = reference
			case "prompt":
				node.Instr = reference
			case "body":
				node.Input = reference
			case "override":
				node.VideoInputOverride = &reference
			case "selected-body":
				nodes["source"] = NodeDTO{ID: "source", Role: "work", ResultCurrentID: "text", ResultHistory: []NodeResultDTO{{ID: "text", State: NodeRunDTO{Status: "done", Output: reference}}}}
				edges = []EdgeDTO{{From: "source", To: "video"}}
			}
			nodes[node.ID] = node
			input := nodeVideoContext{WorkflowID: "wf", Node: node, Nodes: nodes, Edges: edges}
			prepared, err := s.prepareIndependentVideo(ctx, input, "cv_explicit_image")
			if err != nil {
				t.Fatal(err)
			}
			defer prepared.release()
			if len(prepared.canvasReferences) != 1 || prepared.canvasReferences[0].AssetID != "assetB" {
				t.Fatal("explicit reference did not use selected image", prepared.canvasReferences)
			}
			if nodes["picture"].Attachments[0].AssetID != "assetA" {
				t.Fatal("explicit reference mutated caller snapshot")
			}
		})
	}
}

func TestNodeVideoSubmissionSelectedTextOwnerDraftIsNotMedia(t *testing.T) {
	s, ctx, wf, owner := nodeVideoImageSelectionFixture(t, false)
	owner.ID, owner.ImageCurrentID = "owner", "missing-current-image"
	owner.ResultHistory = []NodeResultDTO{{ID: "old-text", State: NodeRunDTO{Status: "done", Output: "已采用的旧正文"}}}
	source := NodeDTO{ID: "source", Role: "work", ResultCurrentID: "old-text"}
	// 直接准备当前图片草稿不一致的旧数据，不先规范化；
	// 本例只使用该所属节点已保存的历史文本。
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes = append(f.Workflow.Nodes, source, owner)
	f.Workflow.Edges = []EdgeDTO{{From: "source", To: "82"}}
	if err = s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	repo := s.repo.(nodeSubmissionRepository)
	req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_text_owner_draft_123456")
	req.Edges = f.Workflow.Edges
	for _, id := range []string{"source", "owner"} {
		stored, err := repo.LoadNodeDraft(ctx, wf, id)
		if err != nil {
			t.Fatal(err)
		}
		draft := stored.Node
		draft.ResultHistory, draft.ImageHistory = nil, nil
		req.Inputs = append(req.Inputs, domain.NodeVideoInputDraft{Node: draft, BaseRevision: stored.Node.TaskRevision})
	}
	response, err := s.SubmitNodeVideo(ctx, wf, "82", req)
	if err != nil || response.Status != "accepted" {
		t.Fatal("non-media selected owner blocked a real submission", response, err)
	}
	state, err := s.canvasVideos.Load(ctx, 1)
	if err != nil || len(state.Jobs) != 1 || len(state.Jobs[0].References) != 0 || !strings.Contains(state.Jobs[0].Prompt, "已采用的旧正文") {
		t.Fatal("selected text was replaced or owner was uploaded", state.Jobs, err)
	}
	saved, err := repo.LoadNodeDraft(ctx, wf, "owner")
	if err != nil || saved.Node.ImageCurrentID != owner.ImageCurrentID || len(saved.Node.ImageHistory) != len(owner.ImageHistory) || len(saved.Node.ResultHistory) != 1 {
		t.Fatal("reading old text rewrote the owner's image draft or history", saved.Node, err)
	}
}

func TestNodeVideoSubmissionSavedInputsAndEdgeOmission(t *testing.T) {
	for _, edges := range []string{"omitted", "explicit-empty"} {
		t.Run(edges, func(t *testing.T) {
			s, ctx, wf, _ := nodeVideoImageSelectionFixture(t, true)
			f, err := s.loadDefinition(ctx, wf)
			if err != nil {
				t.Fatal(err)
			}
			for i := range f.Workflow.Nodes {
				if f.Workflow.Nodes[i].ID == "picture" {
					f.Workflow.Nodes[i].ImageCurrentID = "versionB"
				}
			}
			if err = normalizeImageNodes(f.Workflow.Nodes); err != nil {
				t.Fatal(err)
			}
			f.Workflow.Edges = []EdgeDTO{{From: "picture", To: "82"}}
			if err = s.storeDefinition(ctx, f); err != nil {
				t.Fatal(err)
			}
			req := nodeSubmissionRequest(t, s, ctx, wf, "82", "request_saved_input_edges_123456")
			req.Inputs = nil
			if edges == "omitted" {
				req.Edges = nil
			}
			response, err := s.SubmitNodeVideo(ctx, wf, "82", req)
			if err != nil || response.Status != "accepted" {
				t.Fatal(response, err)
			}
			state, err := s.canvasVideos.Load(ctx, 1)
			if err != nil || len(state.Jobs) != 1 {
				t.Fatal(state.Jobs, err)
			}
			input, err := s.repo.(nodeSubmissionRepository).LoadNodeContext(ctx, wf, "82")
			if err != nil {
				t.Fatal(err)
			}
			if edges == "omitted" {
				if len(state.Jobs[0].References) != 1 || state.Jobs[0].References[0].AssetID != "assetB" || len(input.Edges) != 1 || input.Edges[0].From != "picture" {
					t.Fatal("omitting inputs/edges lost the saved selected image", state.Jobs[0].References, input.Edges)
				}
			} else if len(state.Jobs[0].References) != 0 || len(input.Edges) != 0 {
				t.Fatal("explicit empty edges did not disconnect the saved input", state.Jobs[0].References, input.Edges)
			}
		})
	}
}
