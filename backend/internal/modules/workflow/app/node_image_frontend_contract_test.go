package app

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"backend/internal/modules/workflow/domain"
	workflowhttp "backend/internal/modules/workflow/http"
)

// 夹具由 fronted/scripts/independent-image.contract.mjs 用真实前端构造函数生成；
// 这里原样（仅替换服务器版本令牌）经严格解码的真实 Handler + Service + FS 受理。
func TestNodeImageFrontendSerializationContract(t *testing.T) {
	data, err := os.ReadFile("testdata/independent_image_request.json")
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		Request map[string]any `json:"request"`
		Nodes   []NodeDTO      `json:"nodes"`
		Edges   []EdgeDTO      `json:"edges"`
	}
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	s, g, _ := imageSubmissionService(t)
	ctx := testWorkflowContext()
	for i := range fixture.Nodes {
		fixture.Nodes[i].ImageGeneration, fixture.Nodes[i].TaskRevision = nil, ""
	}
	wf := seedWorkflow(t, s, fixture.Nodes, fixture.Edges)
	// 版本令牌来自服务器；其余字段保持前端原样。
	fixture.Request["baseRevision"] = nodeRevision(t, s, wf, "contract_target")
	inputs := fixture.Request["inputs"].([]any)
	for _, item := range inputs {
		value := item.(map[string]any)
		value["baseRevision"] = nodeRevision(t, s, wf, value["node"].(map[string]any)["id"].(string))
	}
	body, _ := json.Marshal(fixture.Request)
	mux := http.NewServeMux()
	workflowhttp.NewHandler(s).RegisterRoutes(mux)
	request := httptest.NewRequest("POST", "/api/workflows/"+wf+"/nodes/contract_target/image-submissions", bytes.NewReader(body)).WithContext(ctx)
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	var envelope nodeSubmissionHTTPEnvelope
	_ = json.Unmarshal(response.Body.Bytes(), &envelope)
	var dto domain.NodeImageSubmissionDTO
	_ = json.Unmarshal(envelope.Data, &dto)
	if response.Code != 200 || dto.Status != "accepted" {
		t.Fatalf("frontend-serialized request rejected: %d %s", response.Code, response.Body.String())
	}
	done := waitImageState(t, s, wf, "contract_target", "succeeded")
	refs := g.referenceData()
	// 手选参考在前，连线来源按采用版本 B（不是旧附件 A）；同名不以名称认图。
	if len(refs) != 1 || len(refs[0]) != 2 || refs[0][0] != "contract-own-ref" || refs[0][1] != "contract-source-b" {
		t.Fatalf("references: %v", refs)
	}
	if done.ImageGeneration.ID == "img_forged" || done.ImageCategory != "scene" {
		t.Fatalf("server-owned or draft fields mishandled: %+v", done.ImageGeneration)
	}
}
