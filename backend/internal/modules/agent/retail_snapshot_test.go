package agent

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/rating"
	"context"
	"encoding/json"
	"testing"
)

type freeRetailEngine struct{ *fakeEngine }

func (e *freeRetailEngine) AvailableBalance(context.Context) (string, error) { return "0", nil }
func (e *freeRetailEngine) Models(context.Context) ([]chat.ModelInfo, error) {
	d := rating.Description{Status: "free", Label: "免费"}
	return []chat.ModelInfo{{Ref: "test", Source: "platform", Capabilities: chat.Capabilities{Tools: true}, PriceDescription: &d}}, nil
}

func TestFreeRetailModelCanRunAtConversationLimitWithZeroBalance(t *testing.T) {
	e := &freeRetailEngine{fakeEngine: &fakeEngine{invoke: func(context.Context, chat.Request, int64, func(chat.Event)) (chat.Result, error) {
		return chat.Result{Message: chat.Message{Role: "assistant", Content: "free"}}, nil
	}}}
	m, err := New(t.TempDir(), nil, e)
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	thread, err := m.svc.Create(ctx, CreateReq{})
	if err != nil {
		t.Fatal(err)
	}
	thread.CostMicros, thread.SettledMicros = 1000000, 1000000
	if err = m.svc.put(ctx, 1, thread); err != nil {
		t.Fatal(err)
	}
	if err = m.svc.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}); err != nil {
		t.Fatal("free call blocked", err)
	}
	got, err := m.svc.Get(ctx, thread.ID)
	if err != nil || got.CostMicros != 1000000 || e.calls.Load() != 1 {
		t.Fatal(got, err, e.calls.Load())
	}
}

func TestAgentToolContinuationSharesOperationAndRetailSnapshots(t *testing.T) {
	s, e, ctx, thread := fixture(t)
	v, err := rating.BuildTemplate(rating.Template{Mode: "per_request", UnitPrice: "0.1"}, "route-text:test", "retail", "text")
	if err != nil {
		t.Fatal(err)
	}
	operation := ""
	e.invoke = func(callCtx context.Context, _ chat.Request, _ int64, _ func(chat.Event)) (chat.Result, error) {
		op := rating.Operation(callCtx)
		if op == "" {
			t.Error("missing operation")
		}
		if operation == "" {
			operation = op
			return chat.Result{Message: chat.Message{Role: "assistant", Calls: []chat.Call{{ID: "docs-call", Name: "docs.search", Arguments: json.RawMessage(`{"query":"画布"}`)}}}, PriceSnapshot: &v, PriceSnapshots: map[string]rating.Version{"provider-one": v}}, nil
		}
		if op != operation {
			t.Error("new operation for technical continuation")
		}
		if snapshot, ok := rating.Snapshot(callCtx); !ok || snapshot.ID != v.ID {
			t.Error("missing immutable retail snapshot", snapshot)
		}
		if snapshots := chat.PriceSnapshots(callCtx); snapshots["provider-one"].ID != v.ID {
			t.Error("missing legacy candidate snapshots", snapshots)
		}
		return chat.Result{Message: chat.Message{Role: "assistant", Content: "done"}}, nil
	}
	err = s.Run(ctx, thread.ID, sendReq(), func(event EventDTO) {
		if event.Type == "tool_call" {
			if e := s.ToolResult(ctx, thread.ID, ToolResultReq{RunID: event.RunID, CallID: event.Call.ID, Result: json.RawMessage(`{"sections":[]}`)}); e != nil {
				t.Error(e)
			}
		}
	})
	if err != nil || e.calls.Load() != 2 {
		t.Fatal(err, e.calls.Load())
	}
}
