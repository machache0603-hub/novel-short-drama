package repository

import (
	"context"
	"errors"
	"reflect"
	"sync"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func testTrashStorage(t *testing.T, repo Repository) {
	t.Helper()
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	raw := repo.(TrashRepository)
	defs := repo.(DefinitionRepository)
	f := WorkflowFile{Workflow: WorkflowDTO{ID: "wf_trash", Name: "保留原内容", UpdatedAt: "2026-11-10T01:00:00Z"}, LastRun: &RunDTO{ID: "rn_original", Status: "done"}}
	if err := repo.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	original, err := repo.Load(ctx, f.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := raw.SetTrashed(other, f.Workflow.ID, "2026-11-10T02:00:00Z"); !errors.Is(err, ErrNotFound) {
		t.Fatal("cross-owner trash", err)
	}
	if err := raw.SetTrashed(ctx, f.Workflow.ID, "2026-11-10T02:00:00Z"); err != nil {
		t.Fatal(err)
	}
	if err := raw.SetTrashed(ctx, f.Workflow.ID, "2026-11-11T02:00:00Z"); err != nil {
		t.Fatal(err)
	}
	items, err := raw.TrashedSummaries(ctx)
	if err != nil || len(items) != 1 || items[0].TrashedAt != "2026-11-10T02:00:00Z" {
		t.Fatal(items, err)
	}
	if items, err := raw.TrashedSummaries(other); err != nil || len(items) != 0 {
		t.Fatal("owner isolation", items, err)
	}
	if _, err := repo.Load(ctx, f.Workflow.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("normal load exposed trash", err)
	}
	if _, err := defs.LoadRun(ctx, f.Workflow.ID, "rn_original"); err == nil {
		t.Fatal("normal history exposed trash")
	}
	if items, err := repo.List(ctx); err != nil || len(items) != 0 {
		t.Fatal(items, err)
	}
	if items, err := defs.Summaries(ctx); err != nil || len(items) != 0 {
		t.Fatal(items, err)
	}
	if err := repo.Store(ctx, original); !errors.Is(err, ErrNotFound) {
		t.Fatal("late write resurrected trash", err)
	}
	if err := raw.SetTrashed(other, f.Workflow.ID, ""); !errors.Is(err, ErrNotFound) {
		t.Fatal("cross-owner restore", err)
	}
	if err := raw.SetTrashed(ctx, f.Workflow.ID, ""); err != nil {
		t.Fatal(err)
	}
	restored, err := repo.Load(ctx, f.Workflow.ID)
	if err != nil || !reflect.DeepEqual(restored, original) {
		t.Fatalf("restore changed content/history: %v\n%+v\n%+v", err, original, restored)
	}
	// Race a previously read snapshot against moving to trash. The marker must
	// survive whichever writer reaches storage first.
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			err := repo.Store(ctx, original)
			if err != nil && !errors.Is(err, ErrNotFound) {
				t.Error(err)
			}
		})
	}
	wg.Go(func() {
		if err := raw.SetTrashed(ctx, f.Workflow.ID, "2026-11-12T01:00:00Z"); err != nil {
			t.Error(err)
		}
	})
	wg.Wait()
	if _, err := repo.Load(ctx, f.Workflow.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("concurrent write resurrected trash", err)
	}
	if err := raw.SetTrashed(ctx, f.Workflow.ID, ""); err != nil {
		t.Fatal(err)
	}
	if run, err := defs.LoadRun(ctx, f.Workflow.ID, "rn_original"); err != nil || run.Status != "done" {
		t.Fatal("concurrent trash pruned archived history", run, err)
	}
}

func TestWorkflowTrashFS(t *testing.T) {
	repo, err := newFSRepository(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	testTrashStorage(t, repo)
}

func TestWorkflowTrashPG(t *testing.T) {
	pool := concurrencyTestPool(t)
	_, err := pool.Exec(context.Background(), `CREATE TABLE workflows(id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL, wf_id TEXT NOT NULL, name TEXT NOT NULL, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(user_id,wf_id));
	CREATE TABLE workflow_runs(id BIGSERIAL PRIMARY KEY, workflow_id BIGINT REFERENCES workflows(id), run_id TEXT NOT NULL, data JSONB NOT NULL, UNIQUE(workflow_id,run_id));`)
	if err != nil {
		t.Fatal(err)
	}
	testTrashStorage(t, newPGRepository(pool))
}
