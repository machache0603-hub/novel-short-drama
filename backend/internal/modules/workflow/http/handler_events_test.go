package workflowhttp

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"backend/internal/middleware"
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/errs"
)

type eventsStub struct {
	Service
	mu      sync.Mutex
	value   domain.RunUpdateDTO
	changes chan struct{}
	reads   chan struct{}
	closed  chan struct{}
	denied  bool
}

func (s *eventsStub) WatchBrowserRun(context.Context, string, string) (<-chan struct{}, func(), error) {
	if s.denied {
		return nil, nil, errs.Forbidden(10005, "denied")
	}
	return s.changes, func() { close(s.closed) }, nil
}
func (s *eventsStub) RunUpdates(_ context.Context, _, _ string, since uint64, offset int) (domain.RunUpdateDTO, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d := s.value
	d.Reset = since != d.Version
	select {
	case s.reads <- struct{}{}:
	default:
	}
	return d, nil
}
func TestRunEventsStreamsThroughRequestLoggingAndClosesAtTerminal(t *testing.T) {
	s := &eventsStub{changes: make(chan struct{}, 1), reads: make(chan struct{}, 4), closed: make(chan struct{}), value: domain.RunUpdateDTO{ID: "br_one", Version: 1, Status: "running", States: map[string]domain.NodeRunDTO{"v": {Status: "running", Error: "https://private.example/token?secret=x upstream failed", VideoProgress: &contract.VideoProgressDTO{Kind: "browser", Progress: 0}}}, Logs: []domain.LogEntry{}}}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	server := httptest.NewUnstartedServer(middleware.RequestLog(slog.New(slog.NewTextHandler(io.Discard, nil)))(mux))
	server.EnableHTTP2 = true
	server.StartTLS()
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", server.URL+"/api/workflows/w/runs/br_one/events?since=0&offset=0", nil)
	res, err := server.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || res.ProtoMajor != 2 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") || res.Header.Get("X-Accel-Buffering") != "no" {
		t.Fatal(res.StatusCode, res.Header)
	}
	reader := bufio.NewReader(res.Body)
	frame := func() string {
		t.Helper()
		var b strings.Builder
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				t.Fatal(err)
			}
			if line == "\n" {
				return b.String()
			}
			b.WriteString(line)
		}
	}
	if !strings.HasPrefix(frame(), "event: ping\n") {
		t.Fatal("missing initial flush")
	}
	readUpdate := func() domain.RunUpdateDTO {
		t.Helper()
		text := frame()
		if strings.Contains(text, "private.example") || strings.Contains(text, "secret=x") {
			t.Fatal("raw provider error leaked")
		}
		if !strings.HasPrefix(text, "event: run\ndata: ") {
			t.Fatal(text)
		}
		var d domain.RunUpdateDTO
		if err := json.Unmarshal([]byte(strings.TrimSpace(strings.TrimPrefix(text, "event: run\ndata: "))), &d); err != nil {
			t.Fatal(err)
		}
		return d
	}
	if d := readUpdate(); d.Version != 1 {
		t.Fatal(d)
	}
	<-s.reads
	s.mu.Lock()
	st := s.value.States["v"]
	st.VideoProgress = &contract.VideoProgressDTO{Kind: "browser", Progress: 37.5}
	s.value.States = map[string]domain.NodeRunDTO{"v": st}
	s.value.Version = 2
	s.mu.Unlock()
	s.changes <- struct{}{}
	if d := readUpdate(); d.States["v"].VideoProgress.Progress != 37.5 {
		t.Fatal(d)
	}
	<-s.reads
	// Same durable snapshot produces no duplicate frame.
	s.changes <- struct{}{}
	<-s.reads
	// The stream survives an idle interval longer than its per-write timeout.
	if !strings.HasPrefix(frame(), "event: ping\n") {
		t.Fatal("idle stream lost heartbeat or repeated an unchanged snapshot")
	}
	s.mu.Lock()
	s.value.Version = 3
	s.value.Status = "cancelled"
	s.mu.Unlock()
	s.changes <- struct{}{}
	if d := readUpdate(); d.Version != 3 || d.Status != "cancelled" {
		t.Fatal(d)
	}
	if body, err := io.ReadAll(reader); err != nil || len(body) != 0 {
		t.Fatal(string(body), err)
	}
	select {
	case <-s.closed:
	case <-ctx.Done():
		t.Fatal("subscription not cleaned")
	}
}

func TestRunEventsRejectsBeforeStreaming(t *testing.T) {
	s := &eventsStub{denied: true}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	for _, path := range []string{"br_one/events?since=0&offset=0", "rn_one/events?since=0&offset=0", "br_one/events?since=NaN&offset=0", "br_one/events?since=0&offset=-1"} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/workflows/w/runs/"+path, nil))
		if w.Code < 400 || strings.Contains(w.Header().Get("Content-Type"), "event-stream") {
			t.Fatal(path, w.Code, w.Header())
		}
	}
}
