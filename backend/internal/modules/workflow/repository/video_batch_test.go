package repository

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func TestBatchWorkflowsOwnerIsolationAndRecovery(t *testing.T) {
	root := t.TempDir()
	r, e := newFSRepository(root)
	if e != nil {
		t.Fatal(e)
	}
	for _, tc := range []struct {
		owner            int64
		id, status, item string
	}{{1, "wf_running", "running", "queued"}, {2, "wf_paused", "paused", "queued"}, {2, "wf_inflight", "paused", "running"}, {3, "wf_cancelled", "cancelled", "done"}} {
		ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: tc.owner})
		f := workflowFile{Workflow: domain.WorkflowDTO{ID: tc.id, Name: "fixture"}, VideoBatch: &VideoBatchRecord{Batch: domain.VideoBatchDTO{ID: "batch-fixture", Status: tc.status, Items: []domain.VideoBatchItem{{NodeID: "n", Status: tc.item}}}}}
		if e = r.StoreDefinition(ctx, f); e != nil {
			t.Fatal(e)
		}
	}
	if e = os.WriteFile(filepath.Join(root, "wf_damaged.json"), []byte("{"), 0600); e != nil {
		t.Fatal(e)
	}
	refs, e := r.BatchWorkflows(context.Background())
	if e == nil {
		t.Fatal("corrupt definition was not reported")
	}
	got := map[string]int64{}
	for _, r := range refs {
		got[r.WorkflowID] = r.OwnerID
	}
	if len(got) != 2 || got["wf_running"] != 1 || got["wf_inflight"] != 2 {
		t.Fatalf("recovery scope: %+v", got)
	}
}
