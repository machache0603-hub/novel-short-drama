package workflowhttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

type canvasSnapshotStub struct {
	Service
	detail domain.WorkflowDetail
	err    error
	reads  int
}

func (s *canvasSnapshotStub) GetCanvas(context.Context, string) (domain.WorkflowDetail, error) {
	s.reads++
	return s.detail, s.err
}

func TestCanvasValidatorChecksPermissionAndLatestContent(t *testing.T) {
	s := &canvasSnapshotStub{detail: domain.WorkflowDetail{HistoryIndexed: true}}
	s.detail.Workflow.ID = "canvas"
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	request := func(etag string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "/api/workflows/canvas/canvas", nil)
		r.Header.Set("If-None-Match", etag)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	first := request("")
	etag := first.Header().Get("ETag")
	if first.Code != 200 || etag == "" || !strings.Contains(first.Body.String(), `"historyIndexed":true`) {
		t.Fatal(first.Code, first.Body.String())
	}
	if first.Header().Get("Cache-Control") != "private, no-cache" || first.Header().Get("Vary") != "Cookie" {
		t.Fatal("用户数据缓存策略错误")
	}
	second := request("W/" + etag)
	if second.Code != 304 || second.Body.Len() != 0 || s.reads != 2 {
		t.Fatal("304 仍须读取和鉴权", second.Code, s.reads)
	}
	s.detail.Workflow.Name = "新的标题"
	changed := request(etag)
	if changed.Code != 200 || changed.Header().Get("ETag") == etag {
		t.Fatal("更新后不能复用旧缓存")
	}
	s.err = domain.ErrNotFound
	denied := request(changed.Header().Get("ETag"))
	if denied.Code != 404 || denied.Header().Get("ETag") != "" {
		t.Fatal("无权访问不能 304", denied.Code)
	}
}
