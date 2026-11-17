package agent

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync/atomic"
	"testing"
	"time"
)

type fakeEngine struct {
	invoke func(context.Context, chat.Request, int64, func(chat.Event)) (chat.Result, error)
	calls  atomic.Int32
}

func (*fakeEngine) AvailableBalance(context.Context) (string, error) { return "100", nil }

func (f *fakeEngine) Models(context.Context) ([]chat.ModelInfo, error) {
	return []chat.ModelInfo{{Ref: "test", Capabilities: chat.Capabilities{Tools: true}}}, nil
}
func (f *fakeEngine) Stream(ctx context.Context, _ string, r chat.Request, budget int64, emit func(chat.Event)) (chat.Result, error) {
	f.calls.Add(1)
	if f.invoke != nil {
		return f.invoke(ctx, r, budget, emit)
	}
	emit(chat.Event{Type: "text_delta", Text: "回答"})
	return chat.Result{Message: chat.Message{Role: "assistant", Content: "回答"}, CostMicros: 10}, nil
}
func (*fakeEngine) CheckCanvas(ctx context.Context, id string) (string, error) {
	if id == "other" {
		return "", ErrNotFound
	}
	if id == "" {
		return "", nil
	}
	return "画布 " + id, nil
}
func (*fakeEngine) CanvasNames(context.Context) (map[string]string, error) {
	return map[string]string{"wf-a": "改名后的画布 A"}, nil
}
func (*fakeEngine) RecordTools(context.Context, string, []string, string) error { return nil }
func fixture(t *testing.T) (*service, *fakeEngine, context.Context, ThreadDTO) {
	t.Helper()
	engine := &fakeEngine{}
	module, err := New(t.TempDir(), nil, engine)
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	thread, err := module.svc.Create(ctx, CreateReq{})
	if err != nil {
		t.Fatal(err)
	}
	return module.svc, engine, ctx, thread
}
func sendReq() SendReq {
	return SendReq{Content: "问题", Model: "test", Page: "storyboard-flow", Mode: "ask"}
}
func TestStorageLimitsDeleteAndOwnership(t *testing.T) {
	s, _, ctx, thread := fixture(t)
	for i := 0; i < 102; i++ {
		if _, err := s.Create(ctx, CreateReq{Title: fmt.Sprint(i)}); err != nil {
			t.Fatal(err)
		}
	}
	list, err := s.List(ctx, "")
	if err != nil || len(list) != 100 {
		t.Fatal(len(list), err)
	}
	if _, err = s.Get(ctx, thread.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("old thread retained")
	}
	current, _ := s.Get(ctx, list[0].ID)
	for i := 0; i < 205; i++ {
		current.Messages = append(current.Messages, MessageDTO{Role: "user", Content: fmt.Sprint(i)})
	}
	s.mu.Lock()
	err = s.put(ctx, 1, current)
	s.mu.Unlock()
	got, _ := s.Get(ctx, current.ID)
	if err != nil || len(got.Messages) != 200 || got.Summary == "" {
		t.Fatal("message bound", err)
	}
	other := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 2})
	if _, err = s.Get(other, current.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("cross user")
	}
	if err = s.Delete(ctx, current.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Get(ctx, current.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("not deleted")
	}
}
func TestRunToolsAndCost(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	engine.invoke = func(ctx context.Context, r chat.Request, budget int64, emit func(chat.Event)) (chat.Result, error) {
		if len(r.Messages) == 1 {
			return chat.Result{Message: chat.Message{Role: "assistant", Calls: []chat.Call{{ID: "call", Name: "docs.search", Arguments: json.RawMessage(`{"query":"连线"}`)}}}, CostMicros: 20}, nil
		}
		if r.Messages[len(r.Messages)-1].Role != "tool" || budget != 999980 {
			t.Error("tool/budget")
		}
		return chat.Result{Message: chat.Message{Role: "assistant", Content: "按文档回答"}, CostMicros: 30}, nil
	}
	err := s.Run(ctx, thread.ID, sendReq(), func(e EventDTO) {
		if e.Type == "tool_call" {
			if err := s.ToolResult(ctx, thread.ID, ToolResultReq{RunID: e.RunID, CallID: e.Call.ID, Result: json.RawMessage(`{"sections":[]}`)}); err != nil {
				t.Error(err)
			}
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	got, _ := s.Get(ctx, thread.ID)
	if got.CostMicros != 50 || len(got.Messages) != 4 {
		t.Fatalf("%+v", got)
	}
}
func TestToolLimitTimeoutStopAndDisconnect(t *testing.T) {
	for _, scenario := range []string{"limit", "tool-timeout", "compute-timeout", "stop", "disconnect"} {
		t.Run(scenario, func(t *testing.T) {
			s, engine, ctx, thread := fixture(t)
			s.computeTimeout = 30 * time.Millisecond
			s.toolTimeout = 10 * time.Millisecond
			runCtx, cancel := context.WithCancel(ctx)
			defer cancel()
			engine.invoke = func(c context.Context, _ chat.Request, _ int64, _ func(chat.Event)) (chat.Result, error) {
				if scenario == "compute-timeout" {
					<-c.Done()
					return chat.Result{}, c.Err()
				}
				calls := []chat.Call{}
				count := 1
				if scenario == "limit" {
					count = 13
				}
				for i := 0; i < count; i++ {
					calls = append(calls, chat.Call{ID: fmt.Sprint(i), Name: "docs.search", Arguments: json.RawMessage(`{"query":"x"}`)})
				}
				return chat.Result{Message: chat.Message{Role: "assistant", Calls: calls}}, nil
			}
			dispatched := 0
			err := s.Run(runCtx, thread.ID, sendReq(), func(e EventDTO) {
				if e.Type == "tool_call" {
					dispatched++
					if scenario == "stop" {
						if err := s.Stop(ctx, thread.ID); err != nil {
							t.Error(err)
						}
					}
					if scenario == "disconnect" {
						cancel()
					}
				}
			})
			if err == nil {
				t.Fatal("expected interruption")
			}
			if scenario == "limit" && dispatched != 0 {
				t.Fatal("over-limit tool executed")
			}
			got, e := s.Get(ctx, thread.ID)
			if e != nil || len(got.Messages) == 0 {
				t.Fatal("lost persisted messages", e)
			}
			if e = s.ToolResult(ctx, thread.ID, ToolResultReq{RunID: "expired", CallID: "0", Result: json.RawMessage(`{"ok":true}`)}); e == nil {
				t.Fatal("late result accepted")
			}
		})
	}
}
func TestReadOnlyAndSettingsRevision(t *testing.T) {
	s, _, ctx, thread := fixture(t)
	ro := ctxutil.WithReadOnly(ctx, true)
	if _, err := s.Create(ro, CreateReq{}); !errors.Is(err, ErrReadOnly) {
		t.Fatal(err)
	}
	if err := s.Run(ro, thread.ID, sendReq(), func(EventDTO) {}); !errors.Is(err, ErrReadOnly) {
		t.Fatal(err)
	}
	if err := s.Delete(ro, thread.ID); !errors.Is(err, ErrReadOnly) {
		t.Fatal(err)
	}
	admin := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 9, Role: "admin"})
	v, err := s.Settings(admin)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.UpdateSettings(admin, v); err != nil {
		t.Fatal(err)
	}
	if _, err = s.UpdateSettings(admin, v); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	if _, err = s.Settings(ctx); err == nil {
		t.Fatal("nonadmin settings")
	}
}
func TestSchemaResultAndFeeLimit(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	for _, input := range []string{`{"query":1}`, `{"query":"a","extra":true}`, `{}`} {
		if validateJSON(s.registry.tools["docs.search"].Input, json.RawMessage(input)) == nil {
			t.Fatal(input)
		}
	}
	if validResult(json.RawMessage(`[]`)) || validResult(json.RawMessage(`null`)) {
		t.Fatal("invalid result")
	}
	thread.CostMicros = 1000000
	s.mu.Lock()
	_ = s.put(ctx, 1, thread)
	s.mu.Unlock()
	if err := s.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}); !errors.Is(err, ErrLimit) || engine.calls.Load() != 0 {
		t.Fatal("fee cap", err)
	}
}
