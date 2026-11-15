package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	workflowhttp "backend/internal/modules/workflow/http"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// imagePGService 使用独立 schema 的真实 PostgreSQL；未提供 TEST_DATABASE_URL 时跳过并在汇总中如实记录。
func imagePGService(t *testing.T) *service {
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
	schema := fmt.Sprintf("node_image_app_%d", time.Now().UnixNano())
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
	if _, err := pool.Exec(ctx, `CREATE TABLE users(id bigint PRIMARY KEY); INSERT INTO users VALUES(1),(2);
	CREATE TABLE workflows(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,user_id bigint NOT NULL REFERENCES users(id),wf_id text NOT NULL,name text NOT NULL,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),UNIQUE(user_id,wf_id));
	CREATE TABLE workflow_runs(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,workflow_id bigint NOT NULL REFERENCES workflows(id),run_id text NOT NULL,data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(workflow_id,run_id));`); err != nil {
		t.Fatal(err)
	}
	s, _, _ := imageSubmissionService(t)
	s.repo = newPGRepository(pool)
	return s
}

func TestNodeImagePostgresHTTPChainAndWholeSaveInterleave(t *testing.T) {
	s := imagePGService(t)
	g := &recordingImageGenerator{gate: make(chan struct{})}
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return g, nil }
	ctx := testWorkflowContext()
	wf := seedWorkflow(t, s, []NodeDTO{imageTarget("target", "PG 链路"), imageTarget("other", "无关节点")}, nil)
	mux := http.NewServeMux()
	workflowhttp.NewHandler(s).RegisterRoutes(mux)
	base := "/api/workflows/" + wf
	body := nodeImageHTTPBody("target", "pg_image_contract_0001", nodeRevision(t, s, wf, "target"), "PG 链路")
	_, envelope := callNodeSubmissionHTTP(t, mux, ctx, "POST", base+"/nodes/target/image-submissions", body)
	var accepted domain.NodeImageSubmissionDTO
	_ = json.Unmarshal(envelope.Data, &accepted)
	if accepted.Status != "accepted" {
		t.Fatalf("PG submit: %s", envelope.Data)
	}
	// 进行中的整图保存（旧页面的无关编辑）与服务端进度交错，不丢生成状态。
	s.updateImagePhase(ctx, wf, "target", accepted.GenerationID, "generating")
	whole, err := s.loadDefinition(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	nodes := append([]NodeDTO(nil), whole.Workflow.Nodes...)
	for i := range nodes {
		nodes[i].ImageGeneration = nil
		if nodes[i].ID == "other" {
			nodes[i].Title = "旧页面改名"
		}
	}
	if err := s.Save(ctx, wf, SaveReq{Name: "images", Nodes: nodes, NodeVersions: map[string]string{"target": accepted.NodeRevision}}); err != nil {
		t.Fatal(err)
	}
	states, err := s.NodeImageStates(ctx, wf, []string{"target"})
	if err != nil || states[0].ImageGeneration == nil || states[0].ImageGeneration.ID != accepted.GenerationID || states[0].ImageGeneration.Progress != 30 {
		t.Fatalf("whole save lost server progress: %+v %v", states, err)
	}
	close(g.gate)
	done := waitImageState(t, s, wf, "target", "succeeded")
	if done.ImageCurrentID != accepted.GenerationID {
		t.Fatalf("PG publish: %+v", done.ImageGeneration)
	}
	_, read := callNodeSubmissionHTTP(t, mux, ctx, "GET", base+"/nodes/target/image-submissions/pg_image_contract_0001", nil)
	var lost domain.NodeImageSubmissionDTO
	_ = json.Unmarshal(read.Data, &lost)
	if lost.GenerationID != accepted.GenerationID {
		t.Fatalf("PG receipt: %s", read.Data)
	}
	if g.calls.Load() != 1 {
		t.Fatalf("PG chain generated %d times", g.calls.Load())
	}
}
