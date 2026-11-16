package agent

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"errors"
	"testing"
)

func TestSettingsCatalogFilteringAndRestart(t *testing.T) {
	s, _, ctx, _ := fixture(t)
	admin := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 9, Role: "admin"})
	settings, _ := s.Settings(admin)
	settings.EnabledSkills = []string{}
	settings.Models = []string{"test"}
	settings.DefaultModel = "test"
	settings.CostLimitMicros = 500000
	saved, err := s.UpdateSettings(admin, settings)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Revision != 1 {
		t.Fatal(saved)
	}
	catalog, err := s.Catalog(ctx, "storyboard-flow", "operate")
	if err != nil || len(catalog.Tools) != 0 || len(catalog.Models) != 1 || catalog.CostLimitMicros != 500000 {
		t.Fatal(catalog, err)
	}
	options, err := s.AdminCatalog(admin)
	if err != nil || len(options.Skills) != 3 || len(options.Tools) != 6 {
		t.Fatal(options, err)
	}
	reloaded, err := s.repo.settings(context.Background())
	if err != nil || reloaded.DefaultModel != "test" || reloaded.CostLimitMicros != 500000 {
		t.Fatal(reloaded, err)
	}
	if _, err = s.UpdateSettings(admin, settings); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
	saved.Models = []string{"hidden"}
	saved.DefaultModel = "hidden"
	if _, err = s.UpdateSettings(admin, saved); err == nil {
		t.Fatal("invisible model accepted")
	}
	if _, err = s.AdminCatalog(ctx); err == nil {
		t.Fatal("nonadmin catalog")
	}
}
func TestParallelUserLimitAndRepeatedCallIDs(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	second, _ := s.Create(ctx, CreateReq{})
	third, _ := s.Create(ctx, CreateReq{})
	entered := make(chan struct{}, 2)
	release := make(chan struct{})
	engine.invoke = func(c context.Context, _ chat.Request, _ int64, _ func(chat.Event)) (chat.Result, error) {
		entered <- struct{}{}
		select {
		case <-release:
			return chat.Result{}, nil
		case <-c.Done():
			return chat.Result{}, c.Err()
		}
	}
	done := make(chan error, 2)
	go func() { done <- s.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}) }()
	<-entered
	go func() { done <- s.Run(ctx, second.ID, sendReq(), func(EventDTO) {}) }()
	<-entered
	if err := s.Run(ctx, third.ID, sendReq(), func(EventDTO) {}); !errors.Is(err, ErrBusy) {
		t.Fatal(err)
	}
	close(release)
	<-done
	<-done
	engine.invoke = func(context.Context, chat.Request, int64, func(chat.Event)) (chat.Result, error) {
		return chat.Result{Message: chat.Message{Role: "assistant", Calls: []chat.Call{{ID: "same", Name: "docs.search", Arguments: json.RawMessage(`{"query":"x"}`)}}}}, nil
	}
	count := 0
	err := s.Run(ctx, third.ID, sendReq(), func(e EventDTO) {
		if e.Type == "tool_call" {
			count++
			_ = s.ToolResult(ctx, third.ID, ToolResultReq{RunID: e.RunID, CallID: e.Call.ID, Result: json.RawMessage(`{"sections":[]}`)})
		}
	})
	if !errors.Is(err, ErrTool) || count != 1 {
		t.Fatal("call replay", count, err)
	}
}
