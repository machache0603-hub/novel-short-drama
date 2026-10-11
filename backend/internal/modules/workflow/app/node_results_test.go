package app

import "testing"

func TestNodeResultsOutliveRunWindowAndProtectSnapshots(t *testing.T) {
	wf := WorkflowDTO{Nodes: []NodeDTO{{ID: "n", Role: "work"}}}
	runs := []RunDTO{}
	for i := 0; i < 15; i++ {
		id := string(rune('a' + i))
		run := RunDTO{ID: id, States: map[string]NodeRunDTO{"n": {GenerationID: id + ":n", Status: "done", Output: "same output", InputSnapshot: &InputSnapshotDTO{Prompt: id}}}}
		runs = append([]RunDTO{run}, runs...)
		if len(runs) > 10 {
			runs = runs[:10]
		}
		archiveNodeResults(&wf, runs)
	}
	if len(wf.Nodes[0].ResultHistory) != 15 {
		t.Fatal(len(wf.Nodes[0].ResultHistory))
	}
	stale := []NodeDTO{{ID: "n", ResultHistory: []NodeResultDTO{{ID: "forged"}}}}
	preserveNodeResults(stale, wf.Nodes)
	if len(stale[0].ResultHistory) != 15 || stale[0].ResultHistory[0].State.InputSnapshot.Prompt != "a" {
		t.Fatal(stale)
	}
	if archiveNodeResults(&wf, runs) {
		t.Fatal("retained output duplicated")
	}
}

func TestArchivedNodeOutputFallbackAndStaleSave(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, err := svc.Create(ctx, "archive")
	if err != nil {
		t.Fatal(err)
	}
	f, err := svc.repo.Load(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes = []NodeDTO{{ID: "n", Role: "work", ResultHistory: []NodeResultDTO{{ID: "g", RunID: "expired-run", State: NodeRunDTO{Status: "done", Output: "完整输出", InputSnapshot: &InputSnapshotDTO{Prompt: "原始提示词"}}}}}}
	if err = svc.repo.Store(ctx, f); err != nil {
		t.Fatal(err)
	}
	out, err := svc.RunOutputs(ctx, detail.Workflow.ID, "expired-run", []string{"n"})
	if err != nil || out["n"].InputSnapshot.Prompt != "原始提示词" {
		t.Fatalf("%+v %v", out, err)
	}
	if err = svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "archive", Nodes: []NodeDTO{{ID: "n", Role: "work"}}}); err != nil {
		t.Fatal(err)
	}
	saved, err := svc.repo.Load(ctx, detail.Workflow.ID)
	if err != nil || len(saved.Workflow.Nodes[0].ResultHistory) != 1 {
		t.Fatal(saved, err)
	}
	preview, err := svc.GetPreview(ctx, detail.Workflow.ID)
	if err != nil || !preview.Workflow.Nodes[0].ResultHistory[0].State.SnapshotTruncated {
		t.Fatal(preview, err)
	}
	again, err := svc.RunOutputs(ctx, detail.Workflow.ID, "expired-run", []string{"n"})
	if err != nil || again["n"].InputSnapshot.Prompt != "原始提示词" {
		t.Fatal(again, err)
	}
}

func TestSelectedResultPersistsWithoutSourceAndIsConsumed(t *testing.T) {
	older := NodeRunDTO{Status: "done", GenerationID: "old:source", Output: "旧结果", OutputAssetID: "old-video", OutputMime: "video/mp4"}
	stored := []NodeDTO{{ID: "source", ResultHistory: []NodeResultDTO{{ID: "old:source", State: older}}}, {ID: "target", Role: "video"}}
	incoming := []NodeDTO{{ID: "target", Role: "video", ResultCurrentID: "old:source"}, {ID: "next", Role: "work"}}
	preserveNodeResults(incoming, stored)
	state, ok := selectedNodeResult(incoming[0], incoming)
	if !ok || state.OutputAssetID != "old-video" {
		t.Fatal("selection lost after source deletion", state)
	}
	f := workflowFile{Workflow: WorkflowDTO{Nodes: incoming, Edges: []EdgeDTO{{From: "target", To: "next"}}}, LastRun: &RunDTO{States: map[string]NodeRunDTO{"target": {Status: "done", Output: "new"}}}}
	retained, err := retainedRunStates(f, "next", runModeSingle)
	if err != nil || retained["target"].Output != "旧结果" {
		t.Fatal(retained, err)
	}
	incoming[0].ResultCurrentID = "forged"
	if _, ok = selectedNodeResult(incoming[0], incoming); ok {
		t.Fatal("accepted unknown result")
	}
}
