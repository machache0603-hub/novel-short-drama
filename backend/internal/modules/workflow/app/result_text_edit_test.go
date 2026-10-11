package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"testing"
)

func TestDirectResultTextEditPersistsAndFeedsDownstream(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, err := svc.Create(ctx, "edit")
	if err != nil {
		t.Fatal(err)
	}
	f, _ := svc.repo.Load(ctx, detail.Workflow.ID)
	f.Workflow.Nodes = []NodeDTO{{ID: "source", Role: "work", ResultHistory: []NodeResultDTO{{ID: "g", RunID: "old", State: NodeRunDTO{Status: "done", GenerationID: "g", Output: "old", InputSnapshot: &InputSnapshotDTO{Prompt: "prompt"}}}}}, {ID: "sink", Role: "input", AutoOutputFor: "source"}, {ID: "next", Role: "work"}}
	f.Workflow.Edges = []EdgeDTO{{From: "source", To: "sink"}, {From: "sink", To: "next"}}
	if err := svc.repo.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	nodes := append([]NodeDTO(nil), f.Workflow.Nodes...)
	nodes[1].ResultCurrentID = "g"
	req := SaveReq{Name: "edit", Nodes: nodes, Edges: f.Workflow.Edges, ResultEdits: []domain.ResultTextEdit{{NodeID: "source", ResultID: "g", Before: "old", Output: "edited"}}}
	if err := svc.Save(ctxutil.WithReadOnly(ctx, true), detail.Workflow.ID, req); err == nil {
		t.Fatal("read-only view edited result")
	}
	if err := svc.Save(ctx, detail.Workflow.ID, req); err != nil {
		t.Fatal(err)
	}
	saved, _ := svc.repo.Load(ctx, detail.Workflow.ID)
	st, ok := selectedNodeResult(saved.Workflow.Nodes[0], saved.Workflow.Nodes)
	if !ok || st.Output != "edited" || st.InputSnapshot.Prompt != "prompt" {
		t.Fatal(st)
	}
	retained, err := retainedRunStates(saved, "next", runModeSingle)
	if err != nil || retained["sink"].Output != "edited" {
		t.Fatal(retained, err)
	}
	// A stale normal autosave cannot overwrite the edited result.
	req.ResultEdits = nil
	if err := svc.Save(ctx, detail.Workflow.ID, req); err != nil {
		t.Fatal(err)
	}
	saved, _ = svc.repo.Load(ctx, detail.Workflow.ID)
	if saved.Workflow.Nodes[0].ResultHistory[0].State.Output != "edited" {
		t.Fatal("stale history replaced edit")
	}
	req.ResultEdits = []domain.ResultTextEdit{{NodeID: "source", ResultID: "g", Before: "old", Output: "conflict"}}
	if err := svc.Save(ctx, detail.Workflow.ID, req); err == nil {
		t.Fatal("accepted stale edit")
	}
	saved, _ = svc.repo.Load(ctx, detail.Workflow.ID)
	if saved.Workflow.Nodes[0].ResultHistory[0].State.Output != "edited" {
		t.Fatal("failed save mutated storage")
	}
	req.ResultEdits = []domain.ResultTextEdit{{NodeID: "source", ResultID: "g", Before: "edited", Output: ""}}
	if err := svc.Save(ctx, detail.Workflow.ID, req); err != nil {
		t.Fatal(err)
	}
	saved, _ = svc.repo.Load(ctx, detail.Workflow.ID)
	st, _ = selectedNodeResult(saved.Workflow.Nodes[0], saved.Workflow.Nodes)
	if st.Output != "" {
		t.Fatal("cannot clear result")
	}
}

func TestEditedTextThroughCompletedPassThrough(t *testing.T) {
	nodes := map[string]NodeDTO{"a": {ID: "a", Role: "work", ResultCurrentID: "g"}, "b": {ID: "b", Role: "output"}, "c": {ID: "c", Role: "input"}, "other": {ID: "other", Role: "work"}}
	states := map[string]NodeRunDTO{"a": {Status: "done", Output: "edited"}, "b": {Status: "done", Output: "old"}, "c": {Status: "done", Output: "old"}, "other": {Status: "done", Output: "separate"}}
	refreshSelectedPassthrough(nodes, []EdgeDTO{{From: "a", To: "b"}, {From: "b", To: "c"}}, states)
	if states["b"].Output != "edited" || states["c"].Output != "edited" || states["other"].Output != "separate" {
		t.Fatal(states)
	}
}

func TestLegacyLatestResultBecomesEditableWithoutDroppingHistory(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	repo, err := repository.NewFSRepository(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc.repo = repo
	detail, err := svc.Create(ctx, "legacy")
	if err != nil {
		t.Fatal(err)
	}
	f, _ := svc.repo.Load(ctx, detail.Workflow.ID)
	f.Workflow.Nodes = []NodeDTO{{ID: "n", Role: "work"}}
	latest := RunDTO{ID: "rn_latest", Status: "done", States: map[string]NodeRunDTO{"n": {Status: "done", Output: "legacy"}}}
	previous := RunDTO{ID: "rn_previous", Status: "done", States: map[string]NodeRunDTO{"n": {Status: "done", Output: "previous"}}}
	f.LastRun = &latest
	f.Runs = []RunDTO{latest, previous}
	if err := svc.repo.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Workflow.Nodes[0].ResultHistory) != 1 {
		t.Fatal("latest result missing", got.Workflow.Nodes)
	}
	saved, _ := svc.repo.Load(ctx, detail.Workflow.ID)
	if len(saved.Runs) != 2 {
		t.Fatal("migration dropped history", saved.Runs)
	}
}
