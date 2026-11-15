package repository

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func nodeTestRepository(t testing.TB, count int) (*fsRepository, context.Context, WorkflowFile) {
	t.Helper()
	repo, err := newFSRepository(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	f := WorkflowFile{OwnerID: 1, Workflow: WorkflowDTO{ID: "wf_nodes", Name: "独立任务", UpdatedAt: "2026-11-15T00:00:00Z", Nodes: []domain.NodeDTO{{ID: "target", Role: "video", Model: "mock", Input: "original"}, {ID: "source", Role: "input", IO: true, Input: "source"}}, Edges: []domain.EdgeDTO{{From: "source", To: "target"}}}}
	for i := 2; i < count; i++ {
		f.Workflow.Nodes = append(f.Workflow.Nodes, domain.NodeDTO{ID: fmt.Sprintf("other_%d", i), Role: "work", Input: string(bytes.Repeat([]byte("z"), 2048))})
	}
	if err := repo.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	return repo, ctx, f
}

func TestNodeContextScopeAndIsolation(t *testing.T) {
	r, ctx, _ := nodeTestRepository(t, 180)
	got, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Nodes) != 2 || len(got.Edges) != 1 || got.Node.TaskRevision == "" || got.ContentVersion == "" {
		t.Fatalf("wrong scope: %+v", got)
	}
	got.Nodes["source"] = domain.NodeDTO{ID: "forged"}
	got.Node.Input = "forged"
	again, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if again.Node.Input != "original" || again.Nodes["source"].Input != "source" {
		t.Fatal("mutable graph cache escaped")
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	if _, err := r.LoadNodeContext(other, "wf_nodes", "target"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cross owner: %v", err)
	}
	if err := r.SetTrashed(ctx, "wf_nodes", "2026-11-15T00:01:00Z"); err != nil {
		t.Fatal(err)
	}
	if _, err := r.LoadNodeContext(ctx, "wf_nodes", "target"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("trash leaked: %v", err)
	}
	if err := r.SetTrashed(ctx, "wf_nodes", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := r.LoadNodeContext(ctx, "wf_nodes", "target"); err != nil {
		t.Fatal(err)
	}
}

func TestNodeDraftAtomicOverlayColdRecoveryAndCompaction(t *testing.T) {
	r, ctx, _ := nodeTestRepository(t, 180)
	before, err := os.ReadFile(r.path(ctx, "wf_nodes"))
	if err != nil {
		t.Fatal(err)
	}
	c, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	node := c.Node
	node.Input = "new target"
	source := c.Nodes["source"]
	source.Input = "new source"
	got, err := r.CommitNodeDrafts(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: node, BaseRevision: node.TaskRevision}, {Node: source, BaseRevision: source.TaskRevision}}, c.Edges, "target")
	if err != nil {
		t.Fatal(err)
	}
	if got.Node.Input != "new target" || got.Nodes["source"].Input != "new source" {
		t.Fatal("patch transaction partially applied")
	}
	after, err := os.ReadFile(r.path(ctx, "wf_nodes"))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(before, after) {
		t.Fatal("independent commit rewrote whole graph")
	}
	fresh, err := newFSRepository(r.root)
	if err != nil {
		t.Fatal(err)
	}
	recovered, err := fresh.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if recovered.ContentVersion != got.ContentVersion {
		t.Fatal("cold replay changed input")
	}
	full, err := fresh.LoadDefinition(ctx, "wf_nodes")
	if err != nil {
		t.Fatal(err)
	}
	if full.NodeDraftSequence != 1 || full.Workflow.Nodes[0].Input != "new target" {
		t.Fatal("whole definition did not merge independent draft")
	}
	if err := fresh.StoreDefinition(ctx, full); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(fresh.nodeDraftDir(ctx, "wf_nodes"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatal("merged draft records not compacted")
	}
	third, _ := newFSRepository(r.root)
	reloaded, err := third.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if reloaded.ContentVersion != got.ContentVersion {
		t.Fatal("compaction changed input")
	}
	// 模拟定义已写入高水位、旧事务来不及清理的崩溃窗口。
	if err := writeJSONAtomic(filepath.Join(third.nodeDraftDir(ctx, "wf_nodes"), "00000000000000000001.json"), nodeDraftTransaction{Sequence: 1}); err != nil {
		t.Fatal(err)
	}
	fourth, _ := newFSRepository(r.root)
	if _, err := fourth.LoadNodeContext(ctx, "wf_nodes", "target"); err != nil {
		t.Fatal(err)
	}
}

func TestNodeDraftStaleSaveAndIncomingProtection(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 30)
	c, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	n := c.Node
	n.Input = "submitted"
	got, err := r.CommitNodeDrafts(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: n, BaseRevision: n.TaskRevision}}, nil, "target")
	if err != nil {
		t.Fatal(err)
	}
	if got.Node.TaskRevision == c.Node.TaskRevision {
		t.Fatal("draft/edge change did not advance revision")
	}
	if err := r.StoreDefinition(ctx, f); !errors.Is(err, domain.ErrNodeConflict) {
		t.Fatalf("stale full save accepted: %v", err)
	}
	if _, err := r.CommitNodeDrafts(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: n, BaseRevision: c.Node.TaskRevision}}, nil, "target"); !errors.Is(err, domain.ErrNodeConflict) {
		t.Fatalf("stale independent patch accepted: %v", err)
	}
	full, err := r.LoadDefinition(ctx, "wf_nodes")
	if err != nil {
		t.Fatal(err)
	}
	full.Workflow.Nodes[0].X = 123
	full.Workflow.Nodes[0].Title = "layout only"
	if err := r.StoreDefinition(ctx, full); err != nil {
		t.Fatal(err)
	}
	c2, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if c2.Node.TaskRevision != got.Node.TaskRevision {
		t.Fatal("layout changed content revision")
	}
	full, err = r.LoadDefinition(ctx, "wf_nodes")
	if err != nil {
		t.Fatal(err)
	}
	full.Workflow.Edges = []domain.EdgeDTO{{From: "source", To: "target"}}
	full.Workflow.Nodes[0].TaskRevision = ""
	if err := r.StoreDefinition(ctx, full); !errors.Is(err, domain.ErrNodeConflict) {
		t.Fatalf("old save overwrote incoming edges: %v", err)
	}
}

func TestNodeContextExplicitReferencesSelectedOwnerAndUnrelatedDrafts(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 4)
	f.Workflow.Nodes[0].Instr = "{{图片:other_2:同名图片}}"
	f.Workflow.Nodes[2].Attachments = []domain.AttachmentDTO{{AssetID: "asset-real", Name: "same.png", Mime: "image/png"}}
	f.Workflow.Nodes[2].Instr = "{{图片:does_not_exist:旧提示词不应读取}}"
	f.Workflow.Nodes[2].ResultCurrentID = "g_selected"
	f.Workflow.Nodes[3].ResultHistory = []domain.NodeResultDTO{{ID: "g_selected", RunID: "rn_original", State: domain.NodeRunDTO{Status: "done", OutputAssetID: "asset-selected", OutputMime: "image/png"}}}
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	c, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := c.Nodes["other_3"]; !ok {
		t.Fatal("selected result owner missing")
	}
	f, err = r.LoadDefinition(ctx, "wf_nodes")
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes[2].Instr = "next run draft"
	f.Workflow.Nodes[0].X = 999
	f.Workflow.Edges[0].FromSide = "right"
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	next, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if c.ContentVersion != next.ContentVersion {
		t.Fatal("unconsumed draft or edge side changed readset")
	}
}

func TestNodeDraftInputPatchKeepsItsIncoming(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 4)
	f.Workflow.Edges = append(f.Workflow.Edges, domain.EdgeDTO{From: "other_2", To: "source"})
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	c, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	source := c.Nodes["source"]
	source.Input = "updated"
	if _, err := r.CommitNodeDrafts(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: c.Node, BaseRevision: c.Node.TaskRevision}, {Node: source, BaseRevision: source.TaskRevision}}, []domain.EdgeDTO{{From: "source", To: "target"}}, "target"); err != nil {
		t.Fatal(err)
	}
	full, err := r.LoadDefinition(ctx, "wf_nodes")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, edge := range full.Workflow.Edges {
		if edge.From == "other_2" && edge.To == "source" {
			found = true
		}
	}
	if !found {
		t.Fatal("read-only upstream owner lost incoming edges")
	}
}

func TestNodeSubmissionPersistenceIdentityAndPending(t *testing.T) {
	r, ctx, _ := nodeTestRepository(t, 3)
	record := domain.NodeSubmissionRecord{SubmissionID: "sub_one", NodeID: "target", PayloadHash: "hash-one", RunID: "rn_original", Phase: "pending", CreatedAt: "2026-11-15T00:00:00Z"}
	if err := r.StoreNodeSubmission(ctx, "wf_nodes", record); err != nil {
		t.Fatal(err)
	}
	pending, err := r.PendingNodeSubmission(ctx, "wf_nodes", "target")
	if err != nil || pending.SubmissionID != record.SubmissionID {
		t.Fatalf("pending: %+v %v", pending, err)
	}
	fresh, _ := newFSRepository(r.root)
	if got, err := fresh.LoadNodeSubmission(ctx, "wf_nodes", record.SubmissionID); err != nil || got.RunID != record.RunID {
		t.Fatalf("lost durable identity: %+v %v", got, err)
	}
	forged := record
	forged.PayloadHash = "other"
	if err := r.StoreNodeSubmission(ctx, "wf_nodes", forged); !errors.Is(err, domain.ErrNodeSubmissionConflict) {
		t.Fatalf("changed payload accepted: %v", err)
	}
	record.Phase = "accepted"
	if err := r.StoreNodeSubmission(ctx, "wf_nodes", record); err != nil {
		t.Fatal(err)
	}
	if _, err := r.PendingNodeSubmission(ctx, "wf_nodes", "target"); !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
		t.Fatalf("terminal remained pending: %v", err)
	}
	record.Phase = "pending"
	if err := r.StoreNodeSubmission(ctx, "wf_nodes", record); !errors.Is(err, domain.ErrNodeSubmissionConflict) {
		t.Fatalf("accepted record regressed: %v", err)
	}
}

func TestNodeResultsAndIndependentRunPreserveCurrentDraft(t *testing.T) {
	r, ctx, _ := nodeTestRepository(t, 3)
	c, _ := r.LoadNodeContext(ctx, "wf_nodes", "target")
	n := c.Node
	n.Input = "new draft"
	n.ResultCurrentID = "selected_old"
	if _, err := r.CommitNodeDrafts(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: n, BaseRevision: n.TaskRevision}}, c.Edges, "target"); err != nil {
		t.Fatal(err)
	}
	result := domain.NodeResultDTO{ID: "rn_new:target", RunID: "rn_new", State: domain.NodeRunDTO{Status: "done", GenerationID: "rn_new:target", OutputAssetID: "asset-new", OutputMime: "video/mp4"}}
	for i := 0; i < 2; i++ {
		got, err := r.AppendNodeResult(ctx, "wf_nodes", "target", result)
		if err != nil {
			t.Fatal(err)
		}
		if got.Input != "new draft" || got.ResultCurrentID != "selected_old" || len(got.ResultHistory) != 1 {
			t.Fatalf("result replaced draft or duplicated: %+v", got)
		}
	}
	run := domain.RunDTO{ID: "rn_new", VideoNodeID: "target", Status: "running", States: map[string]domain.NodeRunDTO{"target": {Status: "queued"}}}
	if err := r.StoreIndependentRun(ctx, "wf_nodes", run); err != nil {
		t.Fatal(err)
	}
	run.Status = "done"
	run.States["target"] = result.State
	if err := r.StoreIndependentRun(ctx, "wf_nodes", run); err != nil {
		t.Fatal(err)
	}
	fresh, _ := newFSRepository(r.root)
	if loaded, err := fresh.LoadIndependentRun(ctx, "wf_nodes", "rn_new"); err != nil || loaded.Status != "done" {
		t.Fatalf("run lost: %+v %v", loaded, err)
	}
	run.Status = "running"
	if err := r.StoreIndependentRun(ctx, "wf_nodes", run); !errors.Is(err, domain.ErrNodeSubmissionConflict) {
		t.Fatalf("terminal run regressed: %v", err)
	}
}

func TestNodeDraftConcurrentChangesDoNotOverwrite(t *testing.T) {
	r, ctx, _ := nodeTestRepository(t, 30)
	c, _ := r.LoadNodeContext(ctx, "wf_nodes", "target")
	var wg sync.WaitGroup
	success := make(chan bool, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			n := c.Node
			n.Input = fmt.Sprint(i)
			_, err := r.CommitNodeDrafts(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: n, BaseRevision: n.TaskRevision}}, c.Edges, "target")
			success <- err == nil
		}(i)
	}
	wg.Wait()
	close(success)
	count := 0
	for ok := range success {
		if ok {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("same revision admitted %d writes", count)
	}
}

func TestNodeSelectedIOAndOverrideIgnoreUnconsumedInputs(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 4)
	f.Workflow.Nodes[1].ResultCurrentID = "g_selected"
	f.Workflow.Nodes[1].ResultHistory = []domain.NodeResultDTO{{ID: "g_selected", RunID: "rn_old", State: domain.NodeRunDTO{Status: "done", Output: "selected"}}}
	f.Workflow.Nodes[1].Instr = "{{图片:missing_old:旧提示词}}"
	f.Workflow.Edges = append(f.Workflow.Edges, domain.EdgeDTO{From: "missing_old", To: "source"})
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	c, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Nodes) != 2 || len(c.Edges) != 1 {
		t.Fatal("selected IO loaded old inputs")
	}
	f.Workflow.Nodes[1].ResultCurrentID = ""
	f.Workflow.Nodes[1].ResultHistory = nil
	override := "local"
	f.Workflow.Nodes[0].VideoInputOverride = &override
	f.Workflow.Nodes[0].Input = "{{图片:missing_old:已覆盖}}"
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	if _, err := r.LoadNodeContext(ctx, "wf_nodes", "target"); err != nil {
		t.Fatal("override read unused source chain", err)
	}
	f.Workflow.Nodes[1].AutoOutputFor = "missing_auto_source"
	f.Workflow.Nodes[1].ResultCurrentID = "unused_selected"
	f.Workflow.Nodes[3].ResultHistory = []domain.NodeResultDTO{{ID: "unused_selected", State: domain.NodeRunDTO{Status: "done", Output: "{{图片:missing_old:unused}}"}}}
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	overridden, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil || len(overridden.Nodes) != 2 {
		t.Fatalf("override followed unused selected owner or auto source: %+v %v", overridden, err)
	}

}

func TestNodeFirstUnchangedCommitProtectsAgainstOldSave(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 3)
	c, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.CommitNodeDrafts(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: c.Node, BaseRevision: c.Node.TaskRevision}}, c.Edges, "target"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(r.nodeDraftDir(ctx, "wf_nodes")); err != nil {
		t.Fatal("first independent commit did not persist protection", err)
	}
	f.Workflow.Nodes[0].Input = "legacy next draft"
	if err := r.StoreDefinition(ctx, f); !errors.Is(err, domain.ErrNodeConflict) {
		t.Fatal("first independent commit allowed old save overwrite", err)
	}
}

func BenchmarkNodeContextCold(b *testing.B) {
	for _, count := range []int{30, 180, 600} {
		b.Run(fmt.Sprint(count), func(b *testing.B) {
			r, ctx, _ := nodeTestRepository(b, count)
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				cold, err := newFSRepository(r.root)
				if err != nil {
					b.Fatal(err)
				}
				if _, err := cold.LoadNodeContext(ctx, "wf_nodes", "target"); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func BenchmarkWholeDefinitionRead(b *testing.B) {
	for _, count := range []int{30, 180, 600} {
		b.Run(fmt.Sprint(count), func(b *testing.B) {
			r, ctx, _ := nodeTestRepository(b, count)
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				if _, err := r.loadBaseForOwner(ctx, "wf_nodes"); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func BenchmarkNodeContextWarm(b *testing.B) {
	for _, count := range []int{30, 180, 600} {
		b.Run(fmt.Sprint(count), func(b *testing.B) {
			r, ctx, _ := nodeTestRepository(b, count)
			if _, err := r.LoadNodeContext(ctx, "wf_nodes", "target"); err != nil {
				b.Fatal(err)
			}
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				if _, err := r.LoadNodeContext(ctx, "wf_nodes", "target"); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

func BenchmarkNodeDraftCommit(b *testing.B) {
	for _, count := range []int{30, 180, 600} {
		b.Run(fmt.Sprint(count), func(b *testing.B) {
			r, ctx, _ := nodeTestRepository(b, count)
			c, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
			if err != nil {
				b.Fatal(err)
			}
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				n := c.Node
				n.Input = fmt.Sprint(i)
				c, err = r.CommitNodeDrafts(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: n, BaseRevision: n.TaskRevision}}, c.Edges, "target")
				if err != nil {
					b.Fatal(err)
				}
			}
			data, _ := json.Marshal(c.Node)
			b.ReportMetric(float64(len(data)), "node-bytes")
		})
	}
}

func TestNodeServerResultDoesNotActivateLegacyDraftProtocol(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 3)
	result := domain.NodeResultDTO{ID: "rn_result:target", RunID: "rn_result", State: domain.NodeRunDTO{Status: "done", GenerationID: "rn_result:target", OutputAssetID: "clip", OutputMime: "video/mp4"}}
	if _, err := r.AppendNodeResult(ctx, "wf_nodes", "target", result); err != nil {
		t.Fatal(err)
	}
	raw, err := r.LoadDefinition(ctx, "wf_nodes")
	if err != nil {
		t.Fatal(err)
	}
	if raw.Workflow.Nodes[0].TaskRevision != "" {
		t.Fatal("server-only result activated client revision")
	}
	f.Workflow.Nodes[0].Input = "next legacy draft"
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
}

func TestNodeResultSelectionConditionalClear(t *testing.T) {
	for _, same := range []bool{true, false} {
		t.Run(fmt.Sprint(same), func(t *testing.T) {
			r, ctx, f := nodeTestRepository(t, 3)
			f.Workflow.Nodes[0].ResultCurrentID = "selected"
			if !same {
				f.Workflow.Nodes[0].ResultCurrentID = "user_new_choice"
			}
			if err := r.StoreDefinition(ctx, f); err != nil {
				t.Fatal(err)
			}
			result := domain.NodeResultDTO{ID: "rn_result:target", RunID: "rn_result", State: domain.NodeRunDTO{Status: "done", GenerationID: "rn_result:target", OutputAssetID: "clip", OutputMime: "video/mp4"}}
			got, err := r.AppendNodeResult(ctx, "wf_nodes", "target", result, "selected")
			if err != nil {
				t.Fatal(err)
			}
			if same && got.ResultCurrentID != "" || !same && got.ResultCurrentID != "user_new_choice" {
				t.Fatal("selection not conditionally preserved", got.ResultCurrentID)
			}
		})
	}
}

func TestNodeVideoStatusOnlyRequestedNodesAndCurrentRuns(t *testing.T) {
	r, ctx, _ := nodeTestRepository(t, 600)
	for _, run := range []domain.RunDTO{
		{ID: "rn_old", VideoNodeID: "target", Status: "done", StartedAt: "2026-11-15T00:00:00Z", States: map[string]domain.NodeRunDTO{"target": {Status: "done", InputSnapshot: &domain.InputSnapshotDTO{Prompt: "old full prompt"}}}},
		{ID: "rn_current", VideoNodeID: "target", Status: "running", StartedAt: "2026-11-15T00:00:01Z", States: map[string]domain.NodeRunDTO{"target": {Status: "running"}}},
		{ID: "rn_other", VideoNodeID: "other_2", Status: "running", StartedAt: "2026-11-15T00:00:01Z", States: map[string]domain.NodeRunDTO{"other_2": {Status: "running"}}},
	} {
		if err := r.StoreIndependentRun(ctx, "wf_nodes", run); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 2; i++ {
		got, err := r.LoadNodeVideoStatus(ctx, "wf_nodes", []string{"target"})
		if err != nil {
			t.Fatal(err)
		}
		if len(got.Nodes) != 1 || len(got.Runs) != 1 || got.Runs[0].ID != "rn_current" {
			t.Fatalf("unrelated status or history leaked: %+v", got)
		}
		if got.Runs[0].States["target"].InputSnapshot != nil {
			t.Fatal("input history copied into status")
		}
	}
}

func TestNodeDraftReadCanRepairBrokenOldClosure(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 3)
	f.Workflow.Nodes[0].Input = "{{图片:missing_old:旧引用}}"
	f.Workflow.Edges = []domain.EdgeDTO{{From: "missing_source", To: "target"}}
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	if _, err := r.LoadNodeContext(ctx, "wf_nodes", "target"); !errors.Is(err, domain.ErrNodeNotFound) {
		t.Fatalf("bad old closure unexpectedly valid: %v", err)
	}
	draft, err := r.LoadNodeDraft(ctx, "wf_nodes", "target")
	if err != nil || len(draft.Nodes) != 1 {
		t.Fatalf("independent draft read traversed old closure: %v", err)
	}
	draft.Node.Input = "fixed"
	got, err := r.CommitNodeDrafts(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: draft.Node, BaseRevision: draft.Node.TaskRevision}}, nil, "target")
	if err != nil || got.Node.Input != "fixed" || len(got.Nodes) != 1 {
		t.Fatalf("could not repair: %+v %v", got, err)
	}
}

func TestNodeContextUsesActualTextOutputAndIgnoresCoveredLocalInput(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 4)
	f.Workflow.Nodes[0].Input = "{{图片:missing_old:被上游覆盖}}"
	f.Workflow.Nodes[1] = domain.NodeDTO{ID: "source", Role: "work", Instr: "{{图片:missing_old:旧提示词}}", ResultHistory: []domain.NodeResultDTO{{ID: "rn_text:source", RunID: "rn_text", State: domain.NodeRunDTO{Status: "done", Output: "{{图片:other_2:参考图}}"}}}}
	f.Workflow.Nodes[2].Attachments = []domain.AttachmentDTO{{AssetID: "actual", Name: "参考图", Kind: "img", Mime: "image/png"}}
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	c, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if _, exists := c.Nodes["other_2"]; !exists {
		t.Fatal("reference in actual text output missing")
	}
	if _, exists := c.Nodes["missing_old"]; exists {
		t.Fatal("covered local draft or unused old prompt read")
	}
}

func TestNodeDraftPreviewRejectsMissingNodeWrites(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 3)
	f.Workflow.PreviewKind = "video-style"
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	draft, err := r.LoadNodeDraft(ctx, "wf_nodes", "new_target")
	if !errors.Is(err, domain.ErrNodeNotFound) || draft.PreviewKind == "" {
		t.Fatal("missing node lost workflow preview metadata", err)
	}
	if _, err := r.CommitNodeDrafts(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: domain.NodeDTO{ID: "new_target", Role: "video"}}}, nil, "new_target"); !errors.Is(err, domain.ErrNodeWorkflowPreview) {
		t.Fatalf("new node bypassed preview: %v", err)
	}
	record := domain.NodeSubmissionRecord{SubmissionID: "sub_preview", NodeID: "new_target", PayloadHash: "hash", Phase: "pending"}
	if err := r.StoreNodeSubmission(ctx, "wf_nodes", record); !errors.Is(err, domain.ErrNodeWorkflowPreview) {
		t.Fatalf("new record bypassed preview: %v", err)
	}
}

func TestNodeSelectedOwnerReadsetTracksActualSelectedState(t *testing.T) {
	r, ctx, f := nodeTestRepository(t, 4)
	f.Workflow.Nodes[1] = domain.NodeDTO{ID: "source", Role: "work", ResultCurrentID: "selected_old"}
	f.Workflow.Nodes[3].ResultHistory = []domain.NodeResultDTO{{ID: "selected_old", State: domain.NodeRunDTO{Status: "done", Output: "chosen"}}, {ID: "latest_unselected", State: domain.NodeRunDTO{Status: "done", Output: "not consumed"}}}
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	initial, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes[3].ResultHistory[1].State.Output = "unrelated latest edited"
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	same, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if same.ContentVersion != initial.ContentVersion {
		t.Fatal("unselected owner result changed readset")
	}
	f.Workflow.Nodes[3].ResultHistory[0].State.Output = "chosen edited"
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	changed, err := r.LoadNodeContext(ctx, "wf_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if changed.ContentVersion == initial.ContentVersion {
		t.Fatal("actual selected content missing from readset")
	}
}
