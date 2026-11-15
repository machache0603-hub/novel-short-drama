package workflowhttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

type nodeSubmissionRouteStub struct {
	Service
	workflowID, nodeID, submissionID, runID string
	calls                                   int
	resolves                                int
	denied                                  bool
}

func (s *nodeSubmissionRouteStub) SubmitNodeVideo(_ context.Context, workflowID, nodeID string, request domain.NodeVideoSubmissionRequest) (domain.NodeVideoSubmissionDTO, error) {
	s.workflowID, s.nodeID, s.submissionID = workflowID, nodeID, request.SubmissionID
	s.calls++
	return domain.NodeVideoSubmissionDTO{SubmissionID: request.SubmissionID, Status: "accepted", RunID: "cv_original"}, nil
}
func (s *nodeSubmissionRouteStub) NodeVideoSubmission(_ context.Context, workflowID, nodeID, submissionID string) (domain.NodeVideoSubmissionDTO, error) {
	s.workflowID, s.nodeID, s.submissionID = workflowID, nodeID, submissionID
	if s.denied {
		return domain.NodeVideoSubmissionDTO{}, domain.ErrNotFound
	}
	return domain.NodeVideoSubmissionDTO{SubmissionID: submissionID, Status: "pending"}, nil
}
func (s *nodeSubmissionRouteStub) NodeVideoResult(_ context.Context, workflowID, nodeID, runID string) (domain.NodeDTO, error) {
	s.workflowID, s.nodeID, s.runID = workflowID, nodeID, runID
	return domain.NodeDTO{ID: nodeID, ResultHistory: []domain.NodeResultDTO{{ID: "result", State: domain.NodeRunDTO{Status: "failed", Error: "private upstream response https://private.example"}}}}, nil
}

func (s *nodeSubmissionRouteStub) ResolveNodeVideoSubmission(_ context.Context, workflowID, nodeID, submissionID string) (domain.NodeVideoSubmissionResolutionDTO, error) {
	s.workflowID, s.nodeID, s.submissionID = workflowID, nodeID, submissionID
	s.resolves++
	if s.denied {
		return domain.NodeVideoSubmissionResolutionDTO{}, domain.ErrNotFound
	}
	return domain.NodeVideoSubmissionResolutionDTO{Closed: true, Submission: domain.NodeVideoSubmissionDTO{SubmissionID: submissionID, Status: "failed"}}, nil
}

func TestNodeSubmissionResolveRouteUsesExplicitPostAndOriginalIdentity(t *testing.T) {
	s := &nodeSubmissionRouteStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	path := "/api/workflows/wf_own/nodes/video/video-submissions/request_1234567890/resolve"
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
	if w.Code != http.StatusMethodNotAllowed || s.resolves != 0 || s.calls != 0 {
		t.Fatal("读取请求封存了提交编号", w.Code, s)
	}
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, path, nil))
	if w.Code != 200 || s.resolves != 1 || s.calls != 0 || s.workflowID != "wf_own" || s.nodeID != "video" || s.submissionID != "request_1234567890" || !strings.Contains(w.Body.String(), `"closed":true`) || !strings.Contains(w.Body.String(), `"status":"failed"`) {
		t.Fatal("显式封存未绑定原编号或调用生成", w.Code, w.Body.String(), s)
	}
	s.denied = true
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, path, nil))
	if w.Code != http.StatusNotFound || strings.Contains(w.Body.String(), `"closed":true`) {
		t.Fatal("权限错误包含封存成功回执", w.Code, w.Body.String())
	}
}

func TestNodeSubmissionRoutesBindOriginalIdentityAndSanitizeResult(t *testing.T) {
	s := &nodeSubmissionRouteStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/workflows/wf_own/nodes/video/video-submissions", strings.NewReader(`{"submissionId":"request_1234567890","node":{"id":"video","role":"video"},"edges":[]}`)))
	if w.Code != 200 || s.calls != 1 || s.workflowID != "wf_own" || s.nodeID != "video" || s.submissionID != "request_1234567890" {
		t.Fatal(w.Code, w.Body.String(), s)
	}
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/wf_own/nodes/video/video-submissions/request_1234567890", nil))
	if w.Code != 200 || s.calls != 1 || !strings.Contains(w.Body.String(), `"status":"pending"`) {
		t.Fatal("核对触发了提交", w.Code, w.Body.String())
	}
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/wf_own/nodes/video/video-result?runId=cv_original", nil))
	if w.Code != 200 || s.runID != "cv_original" || strings.Contains(w.Body.String(), "private") {
		t.Fatal("目标结果未隔离或泄露原始异常", w.Code, w.Body.String())
	}
	s.denied = true
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/foreign/nodes/video/video-submissions/request_1234567890", nil))
	if w.Code != 404 {
		t.Fatal("权限错误被吞掉", w.Code)
	}
}

func TestNodeSubmissionRouteStrictBodyAndIndependentSizeLimit(t *testing.T) {
	s := &nodeSubmissionRouteStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	for _, body := range []string{
		`{"submissionId":"request_1234567890","workflow":{"nodes":[]}}`,
		`{"node":{"id":"video","secret":"forged"}}`,
		`{"node":{"id":"video"}} {}`,
		`{"node":{"id":"video","input":"` + strings.Repeat("a", nodeVideoSubmissionBodyLimit) + `"}}`,
	} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/workflows/wf_own/nodes/video/video-submissions", strings.NewReader(body)))
		if w.Code < 400 || s.calls != 0 {
			t.Fatal("无效或超大单任务请求被提交", w.Code, s.calls)
		}
	}
}
