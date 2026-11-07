package workflowhttp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"backend/internal/modules/workflow/domain"
)

type canvasStateStub struct {
	Service
	since uint64
}

func (s *canvasStateStub) RunUpdates(_ context.Context, _, _ string, since uint64) (domain.RunUpdateDTO, error) {
	s.since = since
	return domain.RunUpdateDTO{ID: "run", Version: 7, Status: "running", States: map[string]domain.NodeRunDTO{"video": {Status: "running"}}, Logs: []domain.LogEntry{{Message: "private diagnostic"}}, LogOffset: 10}, nil
}

func (s *canvasStateStub) RunSummaries(context.Context, string) ([]domain.RunSummaryDTO, error) {
	return []domain.RunSummaryDTO{{ID: "old", Status: "done", NodeCount: 2}}, nil
}

func TestCanvasStateUsesVersionWithoutLogCursor(t *testing.T) {
	s := &canvasStateStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	for _, query := range []string{"since=6", "since=6&offset=100"} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/w/runs/run/updates?"+query, nil))
		var response struct{ Data domain.RunUpdateDTO }
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || w.Code != 200 {
			t.Fatal(w.Code, err)
		}
		if s.since != 6 || response.Data.Version != 7 || response.Data.States["video"].Status != "running" {
			t.Fatal("任务进度应继续按版本同步", response.Data)
		}
		if len(response.Data.Logs) != 0 || response.Data.LogOffset != 0 {
			t.Fatal("兼容字段必须为空，不再向画布传输日志", response.Data)
		}
	}
}

func TestResultHistoryOnlyReturnsSummaries(t *testing.T) {
	mux := http.NewServeMux()
	NewHandler(&canvasStateStub{}).RegisterRoutes(mux)
	for _, query := range []string{"", "?summary=1"} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/w/history"+query, nil))
		var response struct{ Data []map[string]any }
		if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || w.Code != 200 || len(response.Data) != 1 {
			t.Fatal(w.Code, err)
		}
		item := response.Data[0]
		if item["id"] != "old" || item["nodeCount"] != float64(2) || item["states"] != nil || item["logs"] != nil {
			t.Fatal("版本恢复列表只需要摘要", item)
		}
	}
}
