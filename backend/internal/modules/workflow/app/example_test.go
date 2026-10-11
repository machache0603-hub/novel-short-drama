package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

type exampleTestAssets struct{}

func (exampleTestAssets) ReadAsset(ctx context.Context, id string) (AssetFile, error) {
	u, _ := ctxutil.CurrentUser(ctx)
	if u.ID != 7 || id != "sample-image" {
		return AssetFile{}, fmt.Errorf("not owned")
	}
	return AssetFile{Name: "sample.png", Mime: "image/png", Data: []byte("snapshot-image")}, nil
}
func TestExampleCanvasPublicationAndReadOnlyIsolation(t *testing.T) {
	svc := newTestService(t)
	svc.assets = exampleTestAssets{}
	m := &Module{svc: svc, example: &repository.ExampleStore{Path: filepath.Join(t.TempDir(), "example.json")}}
	source := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 7, Role: "user"})
	original := WorkflowDTO{ID: "wf_source", Name: "管理员示例", Nodes: []NodeDTO{{ID: "n1", Title: "示例任务", Input: "原始正文", Model: "user:private", Attachments: []AttachmentDTO{{AssetID: "sample-image", Kind: "img"}}}}, Edges: []EdgeDTO{}}
	if err := svc.repo.Store(source, workflowFile{OwnerID: 7, Workflow: original}); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	m.registerExampleAdminRoutes(mux)
	m.registerExampleRoutes(mux)
	call := func(method, path, body, role string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if role != "" {
			req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: 9, Role: role}))
		}
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, req)
		return res
	}
	publish := `{"enabled":true,"sourceUserId":7,"sourceWorkflowId":"wf_source"}`
	if res := call("PUT", "/api/admin/example-canvas", publish, "user"); res.Code != 403 {
		t.Fatal(res.Code, res.Body.String())
	}
	if res := call("PUT", "/api/admin/example-canvas", publish, "admin"); res.Code != 200 {
		t.Fatal(res.Code, res.Body.String())
	}
	snapshot, err := m.example.Load(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Detail.Workflow.Nodes[0].Model != "" {
		t.Fatal("private model leaked")
	}
	original.Nodes[0].Input = "修改后正文"
	if err := svc.repo.Store(source, workflowFile{OwnerID: 7, Workflow: original}); err != nil {
		t.Fatal(err)
	}
	res := call("GET", "/api/workflows/example", "", "user")
	if res.Code != 200 || !strings.Contains(res.Body.String(), "原始正文") || strings.Contains(res.Body.String(), "修改后正文") || strings.Contains(res.Body.String(), "sourceUserId") || strings.Contains(res.Body.String(), "snapshot-image") {
		t.Fatal(res.Code, res.Body.String())
	}
	if res := call("GET", "/api/workflows/example", "", ""); res.Code != 401 {
		t.Fatal("anonymous preview", res.Code)
	}
	for _, path := range []string{"/api/workflows/example/assets/sample-image?revision=old", "/api/workflows/example/assets/private?revision=" + snapshot.Revision} {
		if res := call("GET", path, "", "user"); res.Code != 404 {
			t.Fatal("unpublished asset exposed", res.Code)
		}
	}
	if res := call("GET", "/api/workflows/example/assets/sample-image?revision="+snapshot.Revision, "", "user"); res.Code != 200 || res.Body.String() != "snapshot-image" {
		t.Fatal(res.Code, res.Body.String())
	}
	if res := call("POST", "/api/workflows/example/copy", "{}", "user"); res.Code != 404 {
		t.Fatal("copy endpoint must not exist", res.Code)
	}
	if res := call("PUT", "/api/admin/example-canvas", `{"enabled":false}`, "admin"); res.Code != 200 {
		t.Fatal(res.Code)
	}
	res = call("GET", "/api/workflows/example", "", "user")
	var envelope struct {
		Data *json.RawMessage `json:"data"`
	}
	_ = json.Unmarshal(res.Body.Bytes(), &envelope)
	if envelope.Data != nil {
		t.Fatal("disabled example remains visible")
	}
	if res := call("GET", "/api/workflows/example/assets/sample-image?revision="+snapshot.Revision, "", "user"); res.Code != 404 {
		t.Fatal("disabled media visible")
	}
	workflows, err := svc.List(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 9, Role: "user"}))
	if err != nil || len(workflows) != 0 {
		t.Fatal("viewing created personal workflows", err)
	}
}
func TestExampleRejectsMissingMediaAndEmptySource(t *testing.T) {
	svc := newTestService(t)
	svc.assets = exampleTestAssets{}
	m := &Module{svc: svc}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 7, Role: "user"})
	wf := WorkflowDTO{ID: "wf_source", Name: "empty", Nodes: []NodeDTO{}}
	_ = svc.repo.Store(ctx, workflowFile{OwnerID: 7, Workflow: wf})
	if _, err := m.publishExample(ctx, 7, wf.ID); err == nil {
		t.Fatal("empty example accepted")
	}
	wf.Nodes = []NodeDTO{{ID: "n1", Input: "{{参考图:private}}"}}
	_ = svc.repo.Store(ctx, workflowFile{OwnerID: 7, Workflow: wf})
	if _, err := m.publishExample(ctx, 7, wf.ID); err == nil {
		t.Fatal("unauthorized reference accepted")
	}
	if _, err := m.publishExample(ctx, 8, wf.ID); err == nil {
		t.Fatal("wrong source owner accepted")
	}
}
