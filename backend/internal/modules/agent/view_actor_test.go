package agent

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"context"
	"errors"
	"testing"
)

func TestViewAssistantBelongsToAdministratorAndCannotOperate(t *testing.T) {
	s, engine, target, _ := fixture(t)
	actor := ctxutil.User{ID: 9, Name: "管理员", Role: "admin"}
	view := ctxutil.WithViewActor(ctxutil.WithReadOnly(target, true), actor)
	admin := ctxutil.WithCurrentUser(context.Background(), actor)
	thread, err := s.Create(view, CreateReq{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.Get(admin, thread.ID); err != nil {
		t.Fatal("admin cannot see own chat", err)
	}
	if _, err = s.Get(target, thread.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("target can see admin chat", err)
	}
	engine.invoke = func(ctx context.Context, req chat.Request, _ int64, _ func(chat.Event)) (chat.Result, error) {
		u, _ := ctxutil.CurrentUser(ctx)
		if u.ID != actor.ID || ctxutil.IsReadOnly(ctx) {
			t.Error("billing principal is not admin")
		}
		for _, tool := range req.Tools {
			if tool.Name == "canvas.apply_commands" {
				t.Error("edit tool in view")
			}
		}
		return chat.Result{Message: chat.Message{Role: "assistant", Content: "回答"}, CostMicros: 10}, nil
	}
	if err = s.Run(view, thread.ID, sendReq(), func(EventDTO) {}); err != nil {
		t.Fatal(err)
	}
	req := sendReq()
	req.Mode = "operate"
	req.ReadOnly = false
	if err = s.Run(view, thread.ID, req, func(EventDTO) {}); !errors.Is(err, ErrReadOnly) {
		t.Fatal("forged mode accepted", err)
	}
	catalog, err := s.Catalog(view, "storyboard-flow", "operate")
	if err != nil {
		t.Fatal(err)
	}
	for _, tool := range catalog.Tools {
		if tool.Risk != "read" {
			t.Fatal("view edit catalog", tool)
		}
	}
	if err = s.Delete(view, thread.ID); err != nil {
		t.Fatal("own chat deletion", err)
	}
}
