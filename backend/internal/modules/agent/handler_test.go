package agent

import (
	"backend/internal/middleware"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAgentSSEThroughRequestLogger(t *testing.T) {
	s, _, ctx, thread := fixture(t)
	h := handler{s: s}
	raw, _ := json.Marshal(sendReq())
	r := httptest.NewRequest("POST", "/api/agent/threads/"+thread.ID+"/messages", bytes.NewReader(raw)).WithContext(ctx)
	r.SetPathValue("id", thread.ID)
	w := httptest.NewRecorder()
	middleware.RequestLog(slog.New(slog.NewTextHandler(io.Discard, nil)))(http.HandlerFunc(h.send)).ServeHTTP(w, r)
	if w.Code != 200 || w.Header().Get("X-Accel-Buffering") != "no" || !strings.Contains(w.Header().Get("Content-Type"), "text/event-stream") || !strings.Contains(w.Body.String(), `"type":"text_delta"`) || !strings.Contains(w.Body.String(), `"type":"done"`) {
		t.Fatal(w.Code, w.Header(), w.Body.String())
	}
}
func TestAgentHTTPDisconnectPersistsInterruptionAndDoesNotReplay(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	engine.invoke = func(context.Context, chat.Request, int64, func(chat.Event)) (chat.Result, error) {
		return chat.Result{Message: chat.Message{Role: "assistant", Calls: []chat.Call{{ID: "read", Name: "docs.search", Arguments: json.RawMessage(`{"query":"x"}`)}}}}, nil
	}
	h := handler{s: s}
	user, _ := ctxutil.CurrentUser(ctx)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r = r.WithContext(ctxutil.WithCurrentUser(r.Context(), user))
		r.SetPathValue("id", thread.ID)
		h.send(w, r)
	}))
	defer server.Close()
	raw, _ := json.Marshal(sendReq())
	response, err := http.Post(server.URL, "application/json", bytes.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	scanner := bufio.NewScanner(response.Body)
	if !scanner.Scan() || !strings.Contains(scanner.Text(), `"type":"tool_call"`) {
		t.Fatal("missing browser call", scanner.Text())
	}
	_ = response.Body.Close()
	deadline := time.Now().Add(5 * time.Second)
	for {
		s.mu.Lock()
		running := s.active[thread.ID] != nil
		s.mu.Unlock()
		if !running {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("disconnected round did not stop")
		}
		time.Sleep(5 * time.Millisecond)
	}
	saved, err := s.Get(ctx, thread.ID)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Messages[len(saved.Messages)-1].Status != "interrupted" || engine.calls.Load() != 1 {
		t.Fatal("lost interruption", saved, engine.calls.Load())
	}
	_, _ = s.Get(ctx, thread.ID)
	if engine.calls.Load() != 1 {
		t.Fatal("GET replayed model")
	}
}
