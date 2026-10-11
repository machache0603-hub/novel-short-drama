package app

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
)

func TestImageRoutePublicationAndExecutionBoundary(t *testing.T) {
	s, g := routeFixture(t)
	ctx := testWorkflowContext()
	g.Icon = "◈"
	s.routes.Groups = []modelRoute{g}
	catalog, err := s.ImageModels(ctx)
	if err != nil || len(catalog.List) != 1 || catalog.List[0].Name != g.Name || catalog.List[0].Icon != g.Icon || catalog.List[0].Ref != "route-image:"+g.Model {
		t.Fatalf("route presentation: %+v %v", catalog, err)
	}
	detail, _ := s.Create(ctx, "publication")
	n := imageFixture()
	n.Model = "managed-image:a:b/gpt-image-2"
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "publication", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, detail.Workflow.ID, n.ID); !errors.Is(err, ErrImageModelUnavailable) {
		t.Fatalf("unpublished model accepted: %v", err)
	}
	s.routes.Groups[0].Enabled = false
	catalog, _ = s.ImageModels(ctx)
	if len(catalog.List) != 0 {
		t.Fatal("disabled group published")
	}
	n.Model = "managed-image:a:gpt-image-2"
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "publication", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	if err := s.GenerateImage(ctx, detail.Workflow.ID, n.ID); !errors.Is(err, ErrImageModelUnavailable) {
		t.Fatalf("disabled group bypassed: %v", err)
	}
}

func TestVideoRoutePublication(t *testing.T) {
	routes := &routeRegistry{Groups: []modelRoute{{Name: "自定义视频名", Icon: "▶", Kind: "video", Model: "seedance-2.0", Enabled: true, Members: []routeMember{{Provider: "v"}}}}}
	r := &videoModelRegistry{routes: routes, managed: []managedVideoProvider{{ID: "v", Name: "upstream", Base: "https://example.com", Key: "secret", Enabled: true, Models: []string{"seedance-2.0", "seedance-2.0-fast"}}}}
	list := r.List()
	if len(list) != 1 || list[0].Name != "自定义视频名" || list[0].Icon != "▶" {
		t.Fatalf("publication: %+v", list)
	}
	s := newTestService(t)
	s.routes = routes
	s.videoModels = r
	if _, ok := s.videoProviderFor(testWorkflowContext(), "managed:v:seedance-2.0-fast").(unavailableVideoGenerator); !ok {
		t.Fatal("unpublished model accepted")
	}
	routes.Groups[0].Enabled = false
	if len(r.List()) != 0 {
		t.Fatal("disabled route published")
	}
}

func TestTextRoutePublicationAndExecutionBoundary(t *testing.T) {
	s := newTestService(t)
	s.resolve = nil
	s.routes = &routeRegistry{Path: filepath.Join(t.TempDir(), "routes.json")}
	s.textProviders = &textProviderRegistry{
		managedStore: &textProviderStore{Path: filepath.Join(t.TempDir(), "text.json")},
		models:       s.models,
	}
	p, err := s.textProviders.saveManaged(context.Background(), "", managedTextProvider{
		Name: "DeepSeek", Base: "https://api.deepseek.com/v1", Key: "sk-test", Models: []string{"deepseek-chat"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.textProviders.enableManaged(context.Background(), p.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := s.routes.Save(context.Background(), modelRoute{Name: "文本主力", Kind: "text", Model: "deepseek-chat", Enabled: true, Threshold: 5, Members: []routeMember{{Provider: p.ID, Priority: 10}}}); err != nil {
		t.Fatal(err)
	}
	models, err := s.Models(testWorkflowContext())
	if err != nil || len(models) != 1 || models[0].Ref != "route-text:deepseek-chat" || models[0].Name != "文本主力" {
		t.Fatalf("unexpected text publication: %+v %v", models, err)
	}
	if got := s.providerFor(testWorkflowContext(), "route-text:deepseek-chat").Name(); got != "deepseek-chat" {
		t.Fatalf("unexpected routed provider: %s", got)
	}
	s.routes.Groups[0].Enabled = false
	models, _ = s.Models(testWorkflowContext())
	if len(models) != 0 {
		t.Fatal("disabled text route must not publish")
	}
	if _, err := s.Assist(testWorkflowContext(), AssistReq{Mode: "node", Model: "route-text:deepseek-chat", Prompt: "生成一个节点"}); !errors.Is(err, ErrModelNotFound) {
		t.Fatalf("disabled text route accepted by assist: %v", err)
	}
	if got := s.providerFor(testWorkflowContext(), "route-text:deepseek-chat").Name(); got != "模型不可用" {
		t.Fatal("disabled text route bypassed")
	}
}
