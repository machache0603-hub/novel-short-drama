package app

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"backend/internal/modules/workflow/domain"
	workflowhttp "backend/internal/modules/workflow/http"
)

type nodeSubmissionHTTPEnvelope struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data"`
}

func callNodeSubmissionHTTP(t *testing.T, mux *http.ServeMux, ctx context.Context, method, path string, body any) (*httptest.ResponseRecorder, nodeSubmissionHTTPEnvelope) {
	t.Helper()
	var data []byte
	var err error
	if body != nil {
		data, err = json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
	}
	request := httptest.NewRequest(method, path, bytes.NewReader(data)).WithContext(ctx)
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	var envelope nodeSubmissionHTTPEnvelope
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("HTTP %d 非协议JSON: %s: %v", response.Code, response.Body.String(), err)
	}
	return response, envelope
}

// 与前端 nodeTaskDraft/videoSubmissionRequest 的序列化字段一致：无整图、无结果历史。
func nodeSubmissionHTTPBody(nodeID, model, submissionID, revision string, duration int) map[string]any {
	body := map[string]any{
		"submissionId": submissionID,
		"node": map[string]any{
			"id": nodeID, "title": "独立契约镜头", "icon": "", "io": false,
			"x": 0, "y": 0, "role": "video", "model": model,
			"instructions": "", "instr": "", "input": "前端只提交本任务正文",
			"reads": []string{}, "writes": []string{}, "attachments": []any{},
			"video": map[string]any{"mode": "text", "durationSec": duration, "aspectRatio": "16:9"},
		},
		"inputs": []any{}, "edges": []any{},
	}
	if revision != "" {
		body["baseRevision"] = revision
	}
	return body
}

func TestNodeSubmissionHTTPContractNewNodeReplayAndScopedRead(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, ctx, _, device := canvasFixture(t, runtime)
			created, err := s.Create(ctx, "新建节点HTTP契约")
			if err != nil {
				t.Fatal(err)
			}
			wf, nodeID := created.Workflow.ID, "local_unsaved_video"
			mux := http.NewServeMux()
			workflowhttp.NewHandler(s).RegisterRoutes(mux)
			path := "/api/workflows/" + wf + "/nodes/" + nodeID + "/video-submissions"
			body := nodeSubmissionHTTPBody(nodeID, "canvas-protocol:"+device+":seedance-2.0-fast", "123e4567-e89b-12d3-a456-426614174000", "", 5)
			response, envelope := callNodeSubmissionHTTP(t, mux, ctx, http.MethodPost, path, body)
			var accepted domain.NodeVideoSubmissionDTO
			if err := json.Unmarshal(envelope.Data, &accepted); err != nil || response.Code != 200 || envelope.Code != 0 || accepted.Status != "accepted" || accepted.RunID == "" || accepted.NodeRevision == "" {
				t.Fatal(response.Code, response.Body.String(), err)
			}
			if accepted.Revisions[nodeID] != accepted.NodeRevision {
				t.Fatal("新建未保存任务没有返回其内容版本", accepted)
			}
			// 模拟丢失响应后的同编号网络重放，真实Handler/Service/文件仓库只能保留一个任务。
			for range 7 {
				response, envelope = callNodeSubmissionHTTP(t, mux, ctx, http.MethodPost, path, body)
				var replay domain.NodeVideoSubmissionDTO
				if err := json.Unmarshal(envelope.Data, &replay); err != nil || response.Code != 200 || replay.RunID != accepted.RunID {
					t.Fatal("原编号网络重放改变运行身份", response.Code, response.Body.String(), err)
				}
			}
			response, envelope = callNodeSubmissionHTTP(t, mux, ctx, http.MethodGet, path+"/"+accepted.SubmissionID, nil)
			var queried domain.NodeVideoSubmissionDTO
			if err := json.Unmarshal(envelope.Data, &queried); err != nil || response.Code != 200 || queried.RunID != accepted.RunID || queried.Status != "accepted" {
				t.Fatal("GET不能核对原受理", response.Code, response.Body.String(), err)
			}
			response, envelope = callNodeSubmissionHTTP(t, mux, ctx, http.MethodGet, "/api/workflows/"+wf+"/video-runs?nodes="+nodeID, nil)
			var runs []RunDTO
			if err := json.Unmarshal(envelope.Data, &runs); err != nil || response.Code != 200 || len(runs) != 1 || runs[0].ID != accepted.RunID || runs[0].VideoNodeID != nodeID || len(runs[0].States) != 1 {
				t.Fatal("节点状态查询未限制原任务范围", response.Code, response.Body.String(), err)
			}
			jobs, err := s.canvasVideos.Load(ctx, 1)
			if err != nil || len(jobs.Jobs) != 1 || jobs.Jobs[0].Submission != "none" || jobs.Jobs[0].Checkpoint != nil {
				t.Fatal("契约夹具不应领取、上传或提交上游生成", jobs, err)
			}
		})
	}
}

func TestNodeSubmissionHTTPContractFailedDraftRevisionAndConflict(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	model := "canvas-protocol:" + device + ":seedance-2.0-fast"
	wf, _ := independentVideoCanvas(t, s, ctx, model, 1)
	current, err := s.repo.(nodeSubmissionRepository).LoadNodeContext(ctx, wf, "82")
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	workflowhttp.NewHandler(s).RegisterRoutes(mux)
	path := "/api/workflows/" + wf + "/nodes/82/video-submissions"
	body := nodeSubmissionHTTPBody("82", model, "123e4567-e89b-12d3-a456-426614174001", current.Node.TaskRevision, 99)
	response, envelope := callNodeSubmissionHTTP(t, mux, ctx, http.MethodPost, path, body)
	var failed domain.NodeVideoSubmissionDTO
	if err := json.Unmarshal(envelope.Data, &failed); err != nil || response.Code != 200 || failed.Status != "failed" || failed.RunID != "" || failed.NodeRevision == "" || failed.Message == "" {
		t.Fatal("明确未受理时没有草稿版本回执", response.Code, response.Body.String(), err)
	}
	response, envelope = callNodeSubmissionHTTP(t, mux, ctx, http.MethodGet, path+"/"+failed.SubmissionID, nil)
	var queried domain.NodeVideoSubmissionDTO
	if err := json.Unmarshal(envelope.Data, &queried); err != nil || response.Code != 200 || queried.Status != "failed" || queried.Revisions["82"] != failed.NodeRevision {
		t.Fatal("GET失败回执没有保持已保存草稿版本", response.Code, response.Body.String(), err)
	}
	body["submissionId"] = "123e4567-e89b-12d3-a456-426614174002"
	response, envelope = callNodeSubmissionHTTP(t, mux, ctx, http.MethodPost, path, body)
	if response.Code != http.StatusConflict || envelope.Code != 60050 {
		t.Fatal("陈旧草稿没有返回明确版本冲突", response.Code, response.Body.String())
	}
	jobs, err := s.canvasVideos.Load(ctx, 1)
	if err != nil || len(jobs.Jobs) != 0 {
		t.Fatal("参数拒绝或版本冲突仍然创建了上游任务", jobs, err)
	}
}

func TestNodeSubmissionHTTPContractOverrideStopsUnusedTextAncestry(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	model := "canvas-protocol:" + device + ":seedance-2.0-fast"
	wf, nodes := independentVideoCanvas(t, s, ctx, model, 1)
	override := "本次明确覆盖的提示词"
	nodes[0].VideoInputOverride = &override
	nodes = append(nodes, NodeDTO{ID: "pass", Role: "input", IO: true}, NodeDTO{ID: "historical_source", Role: "input", IO: true, Input: "未采用的旧文本"})
	edges := []EdgeDTO{{From: "historical_source", To: "pass"}, {From: "pass", To: "82"}}
	if err := s.Save(ctx, wf, SaveReq{Name: "正文覆盖", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	repo := s.repo.(nodeSubmissionRepository)
	target, err := repo.LoadNodeDraft(ctx, wf, "82")
	if err != nil {
		t.Fatal(err)
	}
	source, err := repo.LoadNodeDraft(ctx, wf, "pass")
	if err != nil {
		t.Fatal(err)
	}
	body := nodeSubmissionHTTPBody("82", model, "123e4567-e89b-12d3-a456-426614174003", target.Node.TaskRevision, 5)
	body["node"].(map[string]any)["videoInputOverride"] = override
	body["edges"] = []EdgeDTO{edges[1]}
	// 前端保留直接入边与该source的身份，但不发送未实际采用的历史祖先或重写其入边。
	body["inputs"] = []map[string]any{{"node": map[string]any{"id": "pass", "title": "透传", "role": "input", "io": true}, "baseRevision": source.Node.TaskRevision}}
	mux := http.NewServeMux()
	workflowhttp.NewHandler(s).RegisterRoutes(mux)
	response, envelope := callNodeSubmissionHTTP(t, mux, ctx, http.MethodPost, "/api/workflows/"+wf+"/nodes/82/video-submissions", body)
	var accepted domain.NodeVideoSubmissionDTO
	if err := json.Unmarshal(envelope.Data, &accepted); err != nil || response.Code != 200 || accepted.Status != "accepted" {
		t.Fatal("已覆盖正文仍追踪未采用的文本祖先", response.Code, response.Body.String(), err)
	}
	state, err := s.canvasVideos.Load(ctx, 1)
	if err != nil || len(state.Jobs) != 1 || state.Jobs[0].Prompt != override || state.Jobs[0].Submission != "none" {
		t.Fatal("覆盖正文被替换或夹具意外提交上游", state, err)
	}
}

func TestNodeSubmissionHTTPContractSameNodeImageStillReservesItsNode(t *testing.T) {
	s, ctx, _, device := canvasFixture(t, "electron")
	model := "canvas-protocol:" + device + ":seedance-2.0-fast"
	wf, _ := independentVideoCanvas(t, s, ctx, model, 1)
	current, err := s.repo.(nodeSubmissionRepository).LoadNodeDraft(ctx, wf, "82")
	if err != nil {
		t.Fatal(err)
	}
	// 模拟同ID任务切换类型后的在途图片注册；不能因新入口是video而绕开同节点防重复。
	s.imageJobs.Store(imageJobKey{userID: 1, workflowID: wf, nodeID: "82"}, "image_original_pending")
	mux := http.NewServeMux()
	workflowhttp.NewHandler(s).RegisterRoutes(mux)
	body := nodeSubmissionHTTPBody("82", model, "123e4567-e89b-12d3-a456-426614174004", current.Node.TaskRevision, 5)
	response, envelope := callNodeSubmissionHTTP(t, mux, ctx, http.MethodPost, "/api/workflows/"+wf+"/nodes/82/video-submissions", body)
	var result domain.NodeVideoSubmissionDTO
	if response.Code != http.StatusConflict || envelope.Code != 60055 {
		t.Fatal("同节点已有图片任务没有明确拒绝本次新提交", response.Code, response.Body.String())
	}
	if len(envelope.Data) > 0 {
		if err := json.Unmarshal(envelope.Data, &result); err != nil || result.Status == "accepted" || result.RunID != "" {
			t.Fatal("同节点防重复拒绝包含新运行回执", response.Code, response.Body.String(), err)
		}
	}
	state, err := s.canvasVideos.Load(ctx, 1)
	if err != nil || len(state.Jobs) != 0 {
		t.Fatal("同节点防重复拒绝后仍登记视频", state, err)
	}
}
