package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/rating"
	"bytes"
	"encoding/json"
	"reflect"
	"testing"
)

func acceptedBillingSurvivesCanvasAndNodeSaves(t *testing.T, s *service) {
	t.Helper()
	ctx := testWorkflowContext()
	wf, e := s.Create(ctx, "accepted billing")
	if e != nil {
		t.Fatal(e)
	}
	nodes := []NodeDTO{{ID: "target", Title: "target", Input: "keep"}, {ID: "other", Title: "other", Input: "before"}}
	if e = s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "accepted billing", Nodes: nodes}); e != nil {
		t.Fatal(e)
	}
	f, e := s.repo.Load(ctx, wf.Workflow.ID)
	if e != nil {
		t.Fatal(e)
	}
	f.Runs = []RunDTO{{ID: "old_run_two", Status: "done", StartedAt: "2026-11-17T10:00:00Z", States: map[string]NodeRunDTO{}}, {ID: "old_run_one", Status: "done", StartedAt: "2026-11-17T09:00:00Z", States: map[string]NodeRunDTO{}}}
	f.LastRun = &f.Runs[0]
	if e = s.repo.Store(ctx, f); e != nil {
		t.Fatal(e)
	}
	f, e = s.loadDefinition(ctx, wf.Workflow.ID)
	if e != nil {
		t.Fatal(e)
	}
	v := publishedPlan(t, "route-text:original", "retail", "text", "per_request", "0.2")
	admitted := RunDTO{ID: "accepted_run", Status: "running", States: map[string]NodeRunDTO{"target": {Status: "queued"}}, AcceptedBilling: map[string]map[string]rating.Version{"target": {"provider": v}}, FrozenExecution: map[string]json.RawMessage{"target": json.RawMessage(`{"Key":"private-original-credential"}`)}}
	f.AcceptedRuns = map[string]RunDTO{admitted.ID: admitted}
	f.LastRun, f.Runs = nil, nil
	if e = s.storeDefinition(ctx, f); e != nil {
		t.Fatal(e)
	}
	check := func() {
		stored, e := s.loadDefinition(ctx, wf.Workflow.ID)
		if e != nil {
			t.Fatal(e)
		}
		got := stored.AcceptedRuns[admitted.ID]
		// JSONB 会调整对象顺序和空白；比较全部解码字段，并保留精确数字类型。
		decoded := func(value any) any {
			encoded, err := json.Marshal(value)
			if err != nil {
				t.Fatal(err)
			}
			decoder := json.NewDecoder(bytes.NewReader(encoded))
			decoder.UseNumber()
			var result any
			if err = decoder.Decode(&result); err != nil {
				t.Fatal(err)
			}
			return result
		}
		if !reflect.DeepEqual(decoded(got), decoded(admitted)) {
			t.Fatal("accepted price/execution lost", got)
		}
		var execution map[string]string
		if err := json.Unmarshal(got.FrozenExecution["target"], &execution); err != nil || len(execution) != 1 || execution["Key"] != "private-original-credential" {
			t.Fatal("original private execution credential changed", execution, err)
		}
		history, e := s.RunHistory(ctx, wf.Workflow.ID)
		if e != nil || len(history) != 2 {
			t.Fatal("accepted metadata replaced history", history, e)
		}
	}
	check()
	nodes[1].Title = "whole save unrelated change"
	if e = s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "accepted billing", Nodes: nodes}); e != nil {
		t.Fatal(e)
	}
	check()
	repo, ok := s.repo.(nodeSubmissionRepository)
	if !ok {
		t.Fatal("missing node storage")
	}
	node, e := repo.LoadNodeDraft(ctx, wf.Workflow.ID, "other")
	if e != nil {
		t.Fatal(e)
	}
	next := node.Node
	next.Input = "incremental change"
	if _, e = repo.CommitNodeDrafts(ctx, wf.Workflow.ID, []domain.NodeDraftPatch{{Node: next, BaseRevision: next.TaskRevision}}, nil, "other"); e != nil {
		t.Fatal(e)
	}
	check()
}

func TestAcceptedBillingSurvivesFileCanvasAndNodeSaves(t *testing.T) {
	acceptedBillingSurvivesCanvasAndNodeSaves(t, newTestService(t))
}
func TestAcceptedBillingSurvivesPostgresCanvasAndNodeSaves(t *testing.T) {
	acceptedBillingSurvivesCanvasAndNodeSaves(t, imagePGService(t))
}
