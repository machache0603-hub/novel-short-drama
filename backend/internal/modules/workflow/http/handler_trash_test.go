package workflowhttp

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
)

type trashStub struct {
	Service
	blocked    bool
	action, id string
}

func (s *trashStub) TrashedWorkflows(context.Context) ([]domain.TrashedWorkflow, error) {
	return []domain.TrashedWorkflow{{WorkflowListItem: domain.WorkflowListItem{ID: "wf_kept", Name: "原画布"}, TrashedAt: "2026-11-10T00:00:00Z"}}, nil
}
func (s *trashStub) TrashWorkflow(_ context.Context, id string) error {
	s.action, s.id = "trash", id
	if s.blocked {
		return errs.Conflict(60046, "此画布有图片任务未完成或待核对，暂不能删除；请等待完成或处理原任务后再试")
	}
	return nil
}
func (s *trashStub) RestoreWorkflow(_ context.Context, id string) (domain.WorkflowListItem, error) {
	s.action, s.id = "restore", id
	return domain.WorkflowListItem{ID: id, Name: "原画布"}, nil
}

func TestWorkflowTrashRoutesPreserveSafeReasons(t *testing.T) {
	s := &trashStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/trash", nil))
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"trashedAt"`) || !strings.Contains(w.Body.String(), "wf_kept") {
		t.Fatal(w.Code, w.Body.String())
	}
	for _, action := range []string{"trash", "restore"} {
		w = httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/workflows/wf_kept/"+action, nil))
		if w.Code != 200 || s.action != action || s.id != "wf_kept" {
			t.Fatal(w.Code, s)
		}
	}
	s.blocked = true
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/workflows/wf_kept/trash", nil))
	if w.Code != 409 || !strings.Contains(w.Body.String(), "暂不能删除") {
		t.Fatal(w.Code, w.Body.String())
	}
}
