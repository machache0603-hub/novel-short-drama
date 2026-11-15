package app

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	workflowhttp "backend/internal/modules/workflow/http"
)

// 与前端 imageTaskDraft/imageSubmissionRequest 的序列化字段一致：无整图、无生成状态或费用。
func nodeImageHTTPBody(nodeID, submissionID, revision, prompt string, sources ...map[string]any) map[string]any {
	body := map[string]any{
		"submissionId": submissionID,
		"node": map[string]any{
			"id": nodeID, "title": "独立图片契约", "icon": "", "io": true,
			"x": 0, "y": 0, "role": "image", "model": "managed-image:p:gpt-image-2",
			"instructions": "", "instr": "", "input": "",
			"reads": []string{}, "writes": []string{}, "attachments": []any{},
			"image": map[string]any{"prompt": prompt, "aspectRatio": "1:1", "references": []any{}},
			// 伪造的生成状态与生成历史必须被服务器丢弃。
			"imageGeneration": map[string]any{"id": "img_forged", "status": "succeeded"},
			"imageHistory":    []any{map[string]any{"id": "forged", "source": "generated", "attachment": map[string]any{"assetId": "forged", "kind": "img"}}},
		},
		"inputs": sources,
	}
	if revision != "" {
		body["baseRevision"] = revision
	}
	return body
}

func TestNodeImageHTTPContractNewNodeReplayStatusAndResult(t *testing.T) {
	s, g, _ := imageSubmissionService(t)
	ctx := testWorkflowContext()
	created, err := s.Create(ctx, "图片HTTP契约")
	if err != nil {
		t.Fatal(err)
	}
	wf := created.Workflow.ID
	mux := http.NewServeMux()
	workflowhttp.NewHandler(s).RegisterRoutes(mux)
	base := "/api/workflows/" + wf
	// 未保存的新图片块也可直接提交；省略 edges 表示沿用（新块为空）。
	body := nodeImageHTTPBody("local_new_image", "image_contract_000001", "", "契约提示词")
	response, envelope := callNodeSubmissionHTTP(t, mux, ctx, "POST", base+"/nodes/local_new_image/image-submissions", body)
	if response.Code != 200 || envelope.Code != 0 {
		t.Fatalf("submit: %d %s", response.Code, response.Body.String())
	}
	var accepted domain.NodeImageSubmissionDTO
	_ = json.Unmarshal(envelope.Data, &accepted)
	if accepted.Status != "accepted" || !strings.HasPrefix(accepted.GenerationID, "img_") || accepted.NodeRevision == "" {
		t.Fatalf("receipt: %+v", accepted)
	}
	// 浏览器重放同一 HTTP 请求返回原任务。
	_, replayEnvelope := callNodeSubmissionHTTP(t, mux, ctx, "POST", base+"/nodes/local_new_image/image-submissions", body)
	var replay domain.NodeImageSubmissionDTO
	_ = json.Unmarshal(replayEnvelope.Data, &replay)
	if replay.GenerationID != accepted.GenerationID {
		t.Fatalf("HTTP replay created another job: %+v", replay)
	}
	done := waitImageState(t, s, wf, "local_new_image", "succeeded")
	for _, version := range done.ImageHistory {
		if version.ID == "forged" {
			t.Fatal("client-supplied generated history was persisted")
		}
	}
	_, read := callNodeSubmissionHTTP(t, mux, ctx, "GET", base+"/nodes/local_new_image/image-submissions/image_contract_000001", nil)
	var lost domain.NodeImageSubmissionDTO
	_ = json.Unmarshal(read.Data, &lost)
	if lost.Status != "accepted" || lost.GenerationID != accepted.GenerationID {
		t.Fatalf("lost-response check: %+v", lost)
	}
	_, statusEnvelope := callNodeSubmissionHTTP(t, mux, ctx, "GET", base+"/image-generations?nodes=local_new_image,missing_node", nil)
	var states []domain.NodeImageStateDTO
	_ = json.Unmarshal(statusEnvelope.Data, &states)
	if len(states) != 2 || states[0].ImageGeneration == nil || states[0].ImageGeneration.Status != "succeeded" || !states[1].Missing {
		t.Fatalf("status: %s", statusEnvelope.Data)
	}
	if strings.Contains(string(statusEnvelope.Data), "契约提示词") || strings.Contains(string(statusEnvelope.Data), "imageHistory") {
		t.Fatal("status projection carried prompt or history")
	}
	_, resultEnvelope := callNodeSubmissionHTTP(t, mux, ctx, "GET", base+"/nodes/local_new_image/image-result?generationId="+accepted.GenerationID, nil)
	var result domain.NodeImageResultDTO
	_ = json.Unmarshal(resultEnvelope.Data, &result)
	if result.Version == nil || result.Version.ID != accepted.GenerationID || result.ImageCurrentID != accepted.GenerationID {
		t.Fatalf("result: %s", resultEnvelope.Data)
	}
	// 空范围不读取、超长范围拒绝；不回退整图。
	if response, _ := callNodeSubmissionHTTP(t, mux, ctx, "GET", base+"/image-generations?nodes="+strings.Repeat("n,", 256)+"n", nil); response.Code < 400 {
		t.Fatal("oversized status range accepted")
	}
	_, empty := callNodeSubmissionHTTP(t, mux, ctx, "GET", base+"/image-generations", nil)
	if string(empty.Data) != "[]" {
		t.Fatalf("empty range: %s", empty.Data)
	}
	if g.calls.Load() != 1 {
		t.Fatalf("expected one upstream generation, got %d", g.calls.Load())
	}
	// 同编号不同内容拒绝；旧版本基准冲突拒绝。
	changed := nodeImageHTTPBody("local_new_image", "image_contract_000001", "", "不同内容")
	if response, envelope := callNodeSubmissionHTTP(t, mux, ctx, "POST", base+"/nodes/local_new_image/image-submissions", changed); response.Code != 409 || envelope.Code != domain.ErrNodeSubmissionReuse.Code {
		t.Fatalf("reuse: %d %s", response.Code, response.Body.String())
	}
	stale := nodeImageHTTPBody("local_new_image", "image_contract_000002", "stale-revision", "新内容")
	if response, envelope := callNodeSubmissionHTTP(t, mux, ctx, "POST", base+"/nodes/local_new_image/image-submissions", stale); response.Code != 409 || envelope.Code != domain.ErrNodeConflict.Code {
		t.Fatalf("stale base: %d %s", response.Code, response.Body.String())
	}
}

func TestNodeImageHTTPStrictBody(t *testing.T) {
	s, g, _ := imageSubmissionService(t)
	ctx := testWorkflowContext()
	created, _ := s.Create(ctx, "严格请求")
	mux := http.NewServeMux()
	workflowhttp.NewHandler(s).RegisterRoutes(mux)
	path := "/api/workflows/" + created.Workflow.ID + "/nodes/image/image-submissions"
	for _, body := range []any{
		map[string]any{"submissionId": "strict_request_000001", "workflow": map[string]any{"nodes": []any{}}},
		map[string]any{"submissionId": "strict_request_000002", "node": map[string]any{"id": "image", "role": "video"}},
		map[string]any{"submissionId": "strict_request_000003", "node": map[string]any{"id": "other", "role": "image"}},
		map[string]any{"submissionId": "x", "node": map[string]any{"id": "image", "role": "image"}},
	} {
		if response, _ := callNodeSubmissionHTTP(t, mux, ctx, "POST", path, body); response.Code < 400 {
			t.Fatalf("invalid body accepted: %v %s", body, response.Body.String())
		}
	}
	if g.calls.Load() != 0 {
		t.Fatal("invalid request reached upstream")
	}
}
