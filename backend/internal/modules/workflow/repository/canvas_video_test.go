package repository

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"backend/internal/modules/workflow/domain"
)

func TestCanvasVideoStoreRoundTripIsolationAndCorruption(t *testing.T) {
	root := t.TempDir()
	s := NewCanvasVideoStore(root, nil)
	ctx := context.Background()
	state := domain.CanvasVideoState{Devices: []domain.CanvasVideoDevice{{ID: "electron", Runtime: "electron"}}, Jobs: []domain.CanvasVideoJob{{ID: "cv_job", Attempt: 1, Phase: "review", Submission: "unknown", Checkpoint: &domain.CanvasVideoCheckpoint{SchemaVersion: 1, JobID: "cv_job", Attempt: 1, Stage: "exec_intent", RequestID: "request", DeadlineAt: 123}}}}
	if err := s.Save(ctx, 1, state); err != nil {
		t.Fatal(err)
	}
	loaded, err := s.Load(ctx, 1)
	if err != nil || len(loaded.Jobs) != 1 || loaded.Jobs[0].Checkpoint.RequestID != "request" {
		t.Fatal(loaded, err)
	}
	other, err := s.Load(ctx, 2)
	if err != nil || len(other.Jobs) != 0 {
		t.Fatal(other, err)
	}
	all, err := s.List(ctx)
	if err != nil || len(all) != 1 {
		t.Fatal(all, err)
	}
	if err = os.WriteFile(filepath.Join(root, "1.json"), []byte("corrupt"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Load(ctx, 1); err == nil {
		t.Fatal("corruption ignored")
	}
	if _, err = s.List(ctx); err == nil {
		t.Fatal("startup corruption ignored")
	}
}
