package repository

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func nodeTestPG(t *testing.T) (*pgRepository, context.Context) {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires isolated TEST_DATABASE_URL")
	}
	ctx := context.Background()
	base, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(base.Close)
	schema := fmt.Sprintf("node_context_test_%d", time.Now().UnixNano())
	quoted := pgx.Identifier{schema}.Sanitize()
	if _, err := base.Exec(ctx, "CREATE SCHEMA "+quoted); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = base.Exec(ctx, "DROP SCHEMA "+quoted+" CASCADE") })
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	// 仅隔离夹具，映射既有0001/0006/0023迁移后的列，不创建生产结构。
	if _, err := pool.Exec(ctx, `CREATE TABLE users(id bigint PRIMARY KEY); INSERT INTO users VALUES(1),(2);
	CREATE TABLE workflows(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,user_id bigint NOT NULL REFERENCES users(id),wf_id text NOT NULL,name text NOT NULL,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(user_id,wf_id));
	CREATE TABLE workflow_runs(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,workflow_id bigint NOT NULL REFERENCES workflows(id),run_id text NOT NULL,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(workflow_id,run_id));`); err != nil {
		t.Fatal(err)
	}
	r := newPGRepository(pool)
	ctx = ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 1})
	f := WorkflowFile{OwnerID: 1, Workflow: WorkflowDTO{ID: "wf_pg_nodes", Name: "隔离PG节点", UpdatedAt: "2026-11-15T00:00:00Z", Nodes: []domain.NodeDTO{{ID: "target", Role: "video", Input: "original"}, {ID: "source", Role: "input", IO: true, Input: "input"}}, Edges: []domain.EdgeDTO{{From: "source", To: "target"}}}}
	if err := r.StoreDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	return r, ctx
}

func TestNodePostgresDraftAndSubmissionCompatibility(t *testing.T) {
	r, ctx := nodeTestPG(t)
	c, err := r.LoadNodeContext(ctx, "wf_pg_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Nodes) != 2 || c.Node.TaskRevision == "" {
		t.Fatal("missing scope/revision")
	}
	old, err := r.LoadDefinition(ctx, "wf_pg_nodes")
	if err != nil {
		t.Fatal(err)
	}
	n := c.Node
	n.Input = "updated"
	got, err := r.CommitNodeDrafts(ctx, "wf_pg_nodes", []domain.NodeDraftPatch{{Node: n, BaseRevision: n.TaskRevision}}, nil, "target")
	if err != nil {
		t.Fatal(err)
	}
	if got.Node.Input != "updated" || len(got.Edges) != 0 {
		t.Fatal("draft/edge did not commit")
	}
	fresh := newPGRepository(r.pool)
	after, err := fresh.LoadNodeContext(ctx, "wf_pg_nodes", "target")
	if err != nil || after.ContentVersion != got.ContentVersion {
		t.Fatalf("cold read mismatch %v", err)
	}
	if err := r.StoreDefinition(ctx, old); !errors.Is(err, domain.ErrNodeConflict) {
		t.Fatalf("stale full save: %v", err)
	}
	record := domain.NodeSubmissionRecord{SubmissionID: "sub_pg", NodeID: "target", PayloadHash: "hash", RunID: "rn_pg", Phase: "pending", CreatedAt: "2026-11-15T00:00:00Z", DispatchIntent: true}
	if err := r.StoreNodeSubmission(ctx, "wf_pg_nodes", record); err != nil {
		t.Fatal(err)
	}
	if pending, err := r.PendingNodeSubmission(ctx, "wf_pg_nodes", "target"); err != nil || pending.SubmissionID != record.SubmissionID {
		t.Fatal("pending lost", err)
	}
	forged := record
	forged.PayloadHash = "other"
	if err := fresh.StoreNodeSubmission(ctx, "wf_pg_nodes", forged); !errors.Is(err, domain.ErrNodeSubmissionConflict) {
		t.Fatalf("same ID changed payload: %v", err)
	}
	record.Phase = "accepted"
	if err := r.StoreNodeSubmission(ctx, "wf_pg_nodes", record); err != nil {
		t.Fatal(err)
	}
	if _, err := r.PendingNodeSubmission(ctx, "wf_pg_nodes", "target"); !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
		t.Fatalf("terminal pending: %v", err)
	}
	run := domain.RunDTO{ID: "rn_pg", VideoNodeID: "target", Status: "running", StartedAt: "2026-11-15T00:00:00Z", States: map[string]domain.NodeRunDTO{"target": {Status: "queued"}}}
	if err := r.StoreIndependentRun(ctx, "wf_pg_nodes", run); err != nil {
		t.Fatal(err)
	}
	full, err := r.LoadDefinition(ctx, "wf_pg_nodes")
	if err != nil {
		t.Fatal(err)
	}
	full.Workflow.Name = "layout save"
	if err := r.StoreDefinition(ctx, full); err != nil {
		t.Fatal(err)
	}
	if saved, err := fresh.LoadNodeSubmission(ctx, "wf_pg_nodes", "sub_pg"); err != nil || saved.Phase != "accepted" {
		t.Fatal("full save lost submission namespace", err)
	}
	if saved, err := fresh.LoadIndependentRun(ctx, "wf_pg_nodes", "rn_pg"); err != nil || saved.Status != "running" {
		t.Fatal("full save lost run namespace", err)
	}
	result := domain.NodeResultDTO{ID: "rn_pg:target", RunID: "rn_pg", State: domain.NodeRunDTO{Status: "done", GenerationID: "rn_pg:target", OutputAssetID: "clip", OutputMime: "video/mp4"}}
	for i := 0; i < 2; i++ {
		node, err := r.AppendNodeResult(ctx, "wf_pg_nodes", "target", result)
		if err != nil || node.Input != "updated" || len(node.ResultHistory) != 1 {
			t.Fatalf("append result: %+v %v", node, err)
		}
	}
	status, err := r.LoadNodeVideoStatus(ctx, "wf_pg_nodes", []string{"target"})
	if err != nil || len(status.Nodes) != 1 || len(status.Runs) != 1 || status.Runs[0].ID != "rn_pg" {
		t.Fatalf("PG status scope: %+v %v", status, err)
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	if _, err := r.LoadNodeContext(other, "wf_pg_nodes", "target"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cross-user index: %v", err)
	}
	if err := r.SetTrashed(ctx, "wf_pg_nodes", "2026-11-15T00:01:00Z"); err != nil {
		t.Fatal(err)
	}
	if _, err := r.LoadNodeContext(ctx, "wf_pg_nodes", "target"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cached trash exposed: %v", err)
	}
}

func TestNodePostgresFirstUnchangedCommitProtectsOldSave(t *testing.T) {
	r, ctx := nodeTestPG(t)
	old, err := r.LoadDefinition(ctx, "wf_pg_nodes")
	if err != nil {
		t.Fatal(err)
	}
	c, err := r.LoadNodeContext(ctx, "wf_pg_nodes", "target")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.CommitNodeDrafts(ctx, "wf_pg_nodes", []domain.NodeDraftPatch{{Node: c.Node, BaseRevision: c.Node.TaskRevision}}, c.Edges, "target"); err != nil {
		t.Fatal(err)
	}
	old.Workflow.Nodes[0].Input = "old client different draft"
	if err := r.StoreDefinition(ctx, old); !errors.Is(err, domain.ErrNodeConflict) {
		t.Fatalf("first unchanged independent commit allowed stale overwrite: %v", err)
	}
	fresh := newPGRepository(r.pool)
	c, err = fresh.LoadNodeContext(ctx, "wf_pg_nodes", "target")
	if err != nil || c.Node.Input != "original" {
		t.Fatalf("protected draft changed %+v %v", c.Node, err)
	}
}
