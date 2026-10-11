package app

import (
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func TestImageProviderLifecycle(t *testing.T) {
	r := &imageModelRegistry{managedStore: &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}}
	s := newTestService(t)
	s.imageModels = r
	p := managedImageProvider{Name: "图片服务", Base: "https://images.example.com", Key: "test-private-key", Models: []string{"gpt-image-2", "b/gpt-image-2"}}
	v, err := r.saveManaged(context.Background(), "", p)
	if err != nil {
		t.Fatal(err)
	}
	if v.Enabled {
		t.Fatal("default enabled")
	}
	list, _ := s.ImageModels(testWorkflowContext())
	if len(list.List) != 0 {
		t.Fatal("disabled listed")
	}
	if err = r.enableManaged(context.Background(), v.ID, true); err != nil {
		t.Fatal(err)
	}
	list, _ = s.ImageModels(testWorkflowContext())
	if len(list.List) != 0 {
		t.Fatal("ungrouped model published")
	}
	for _, model := range p.Models {
		provider, resolved, err := r.resolve("managed-image:" + v.ID + ":" + model)
		if err != nil || resolved != model || provider.ID != v.ID {
			t.Fatalf("model did not resolve: %s %v", model, err)
		}
	}
	encoded, _ := json.Marshal(r.adminList())
	if strings.Contains(string(encoded), p.Key) {
		t.Fatal("key leak")
	}
	p.Key = ""
	if _, err = r.saveManaged(context.Background(), v.ID, p); err != nil {
		t.Fatal(err)
	}
	stored, err := r.managedStore.Load(context.Background())
	if err != nil || stored[0].Key != "test-private-key" {
		t.Fatal("key not retained")
	}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerImageAdminRoutes(mux)
	req := httptest.NewRequest("GET", "/api/admin/image-providers", nil)
	req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: 2, Role: "user"}))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != 403 {
		t.Fatal("non-admin access")
	}
	p.Models = []string{"image2.5"}
	if _, err = r.saveManaged(context.Background(), v.ID, p); err == nil {
		t.Fatal("unknown model accepted")
	}
}

func TestXuetianProviderConfiguration(t *testing.T) {
	r := &imageModelRegistry{managedStore: &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}}
	ctx := context.Background()
	p := managedImageProvider{Name: "雪天", Protocol: "xuetianai", Base: "https://xuetianai.com/v1", Key: "private-token", Models: []string{"gpt-image-2"}}
	view, e := r.saveManaged(ctx, "", p)
	if e != nil || view.Protocol != "xuetianai" || view.UnitPrice != "0.03" {
		t.Fatalf("%+v %v", view, e)
	}
	p.Key = ""
	p.UnitPrice = "0.031234"
	if _, e = r.saveManaged(ctx, view.ID, p); e != nil {
		t.Fatal(e)
	}
	stored, e := r.managedStore.Load(ctx)
	if e != nil || stored[0].Key != "private-token" || stored[0].UnitPrice != "0.031234" {
		t.Fatal("protocol/price/key persistence")
	}
	p.Models = []string{"b/gpt-image-2"}
	if _, e = r.saveManaged(ctx, view.ID, p); e == nil {
		t.Fatal("unsupported model accepted")
	}
}
