package app

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func TestBrowserEventsPersistBeforeNotificationAndIsolateOwners(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	wf, id := browserWorkflow(t, s, ctx, device)
	ch, cancel, err := s.WatchBrowserRun(ctx, wf, id)
	if err != nil {
		t.Fatal(err)
	}
	defer cancel()
	other, cleanup := s.browserEvents.subscribe(browserRunWatchKey{owner: 987, workflow: wf, run: id})
	defer cleanup()
	for _, attempt := range []struct {
		ctx    context.Context
		wf, id string
	}{
		{ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 987}), wf, id}, {ctx, "wrong", id}, {ctx, wf, "br_missing"},
	} {
		if _, c, err := s.WatchBrowserRun(attempt.ctx, attempt.wf, attempt.id); err == nil {
			c()
			t.Fatal("unauthorized watcher")
		}
	}
	initial, err := s.RunUpdates(ctx, wf, id, 0, 0)
	if err != nil || !initial.Reset {
		t.Fatal(initial, err)
	}
	if _, err = s.ClaimBrowserVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	for _, event := range []domain.BrowserVideoEvent{{Phase: "submitting"}, {Phase: "accepted", SessionURL: "https://www.doubao.com/chat/123"}, {Phase: "generating"}} {
		if err = s.UpdateBrowserVideo(ctx, token, id, event); err != nil {
			t.Fatal(err)
		}
	}
	value := 37.5
	if err = s.UpdateBrowserVideo(ctx, token, id, domain.BrowserVideoEvent{Phase: "generating", GenerationPercent: &value}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ch:
	default:
		t.Fatal("no durable state notification")
	}
	select {
	case <-ch:
		t.Fatal("burst was not coalesced")
	default:
	}
	select {
	case <-other:
		t.Fatal("another user notified")
	default:
	}
	update, err := s.RunUpdates(ctx, wf, id, initial.Version, initial.LogOffset)
	if err != nil || !update.Reset || update.States["video"].VideoProgress.Progress != value {
		t.Fatal(update, err)
	}
	data, _ := json.Marshal(update)
	if strings.Contains(string(data), "第一行") || strings.Contains(string(data), "doubao.com") {
		t.Fatal("private prompt or session in event")
	}
	again, err := s.RunUpdates(ctx, wf, id, update.Version, update.LogOffset)
	if err != nil || again.Reset || len(again.States) != 0 || len(again.Logs) != 0 || again.Version != update.Version {
		t.Fatal("unchanged snapshot", again, err)
	}
	// A server restart retains the cursor and recovers entirely from durable data.
	restarted := newTestService(t)
	restarted.browserVideos = s.browserVideos
	restored, err := restarted.RunUpdates(ctx, wf, id, update.Version, update.LogOffset)
	if err != nil || restored.Reset {
		t.Fatal("unstable restart cursor", restored, err)
	}
	if err = s.StopRun(ctx, wf, id); err != nil {
		t.Fatal(err)
	}
	select {
	case <-ch:
	default:
		t.Fatal("stop not notified")
	}
	stopped, err := s.RunUpdates(ctx, wf, id, update.Version, update.LogOffset)
	if err != nil || stopped.Status == "running" || !stopped.Reset {
		t.Fatal(stopped, err)
	}
	cancel()
	cancel()
	cleanup()
	if len(s.browserEvents.listeners) != 0 {
		t.Fatal("leaked watcher")
	}
}

func TestBrowserCursorIncludesQueueAndPublication(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	wf, id := browserWorkflow(t, s, ctx, device)
	first, _ := s.RunUpdates(ctx, wf, id, 0, 0)
	browserWorkflow(t, s, ctx, device)
	queued, err := s.RunUpdates(ctx, wf, id, first.Version, first.LogOffset)
	if err != nil || !queued.Reset || queued.States["video"].Queue.Total != 2 {
		t.Fatal(queued, err)
	}
	job, _ := s.ClaimBrowserVideo(ctx, token)
	job.Run, _ = s.browserRun(ctx, wf, id)
	job.Phase = "done"
	job.Published = false
	job.Run.Status = "succeeded"
	st := job.Run.States[job.NodeID]
	st.Status = "succeeded"
	st.OutputAssetID = "result"
	job.Run.States[job.NodeID] = st
	state := domain.BrowserVideoState{Jobs: []domain.BrowserVideoJob{*job}}
	saving := browserRunUpdate(browserJobRun(*job, state), 0, 0)
	if saving.Status != "running" || saving.States[job.NodeID].OutputAssetID != "" {
		t.Fatal("premature result", saving)
	}
	job.Published = true
	job.Run.States[job.NodeID] = st
	published := browserRunUpdate(browserJobRun(*job, state), saving.Version, saving.LogOffset)
	if !published.Reset || published.Status != "succeeded" || published.States[job.NodeID].OutputAssetID != "result" {
		t.Fatal("publication absent", published)
	}
}
