package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

var documentedImageModels = []string{"gpt-image-2", "b/gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst", "gemini-3.1-flash-image-preview", "gemini-3-pro-image-preview", "gemini-3.1-flash-image-preview-plus", "gemini-3-pro-image-preview-plus", "gemini-3.1-flash-lite-image"}

func TestImageCatalogDiscoveryConfigurationAndPublication(t *testing.T) {
	data := make([]map[string]string, 0, len(documentedImageModels)+1)
	for _, model := range append(slices.Clone(documentedImageModels), "midjourney-unlisted") {
		data = append(data, map[string]string{"id": model})
	}
	raw, _ := json.Marshal(map[string]any{"data": data})
	client := &http.Client{Transport: discoveryTransport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(raw)))}, nil
	})}
	for _, protocol := range []string{imagegen.ProtocolTasks, imagegen.ProtocolXuetian} {
		models, err := discoverImageModels(context.Background(), client, "https://example.com", "secret", protocol)
		if err != nil || len(models) != len(documentedImageModels)+1 {
			t.Fatal("catalog read failed", err)
		}
		for i, m := range models {
			want := i < len(documentedImageModels) && (protocol == imagegen.ProtocolTasks || m.ID == "gpt-image-2")
			if m.Supported != want || (m.Capabilities != nil) != want {
				t.Fatal("wrong protocol-specific capability", protocol, m)
			}
		}
	}
	r := &imageModelRegistry{managedStore: &imageProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}}
	view, err := r.saveManaged(context.Background(), "", managedImageProvider{Name: "完整图片", Protocol: imagegen.ProtocolTasks, Base: "https://images.example.com", Key: "private-key", Models: documentedImageModels})
	if err != nil {
		t.Fatal("cannot configure complete image family", err)
	}
	if err = r.enableManaged(context.Background(), view.ID, true); err != nil {
		t.Fatal(err)
	}
	s := newTestService(t)
	s.imageModels = r
	s.routes = &routeRegistry{}
	for _, model := range documentedImageModels {
		g := modelRoute{Name: model, Kind: "image", Model: model, Enabled: true, Members: []routeMember{{Provider: view.ID, Priority: 1}}}
		if err := s.validateRoute(&g); err != nil {
			t.Fatal("cannot group new model", model, err)
		}
		s.routes.Groups = append(s.routes.Groups, g)
	}
	listed, err := s.ImageModels(testWorkflowContext())
	if err != nil || len(listed.List) != len(documentedImageModels) {
		t.Fatal("model publication incomplete", err, listed)
	}
	for _, item := range listed.List {
		c := item.Capabilities
		if !item.Ready || c == nil || c.MaxReferences != 14 || c.DefaultResolution != "1K" {
			t.Fatal("capabilities missing", item)
		}
		if strings.Contains(item.Ref, "gemini-") && len(c.Qualities) != 0 {
			t.Fatal("undocumented Gemini quality published", c)
		}
		if strings.Contains(item.Ref, "lite") && !reflect.DeepEqual(c.Resolutions, []string{"1K"}) {
			t.Fatal("lite exceeds 1K", c)
		}
	}
	mux := http.NewServeMux()
	(&Module{svc: s}).registerImageAdminRoutes(mux)
	req := httptest.NewRequest("GET", "/api/admin/image-providers", nil)
	req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: 1, Role: "admin"}))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	var admin struct {
		Data struct {
			ModelsByProtocol map[string][]string `json:"modelsByProtocol"`
		}
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &admin) != nil || len(admin.Data.ModelsByProtocol[imagegen.ProtocolTasks]) != len(documentedImageModels) || len(admin.Data.ModelsByProtocol[imagegen.ProtocolXuetian]) != 1 || strings.Contains(w.Body.String(), "private-key") {
		t.Fatal("admin protocol catalog mismatch or secret leak", w.Body.String())
	}
}

func TestLiteInvalidResolutionRejectedBeforeChargeOrSubmission(t *testing.T) {
	for _, resolution := range []string{"2K", "4K"} {
		s := newTestService(t)
		const model = "gemini-3.1-flash-lite-image"
		s.routes = &routeRegistry{Groups: []modelRoute{{Name: "Lite", Kind: "image", Model: model, Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
		s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Key: "secret", Base: "https://images.example.com", Protocol: imagegen.ProtocolTasks, Enabled: true, Models: []string{model}}}}
		s.assets, s.assetSink = &imageTestAssets{}, &versionAssetSink{}
		billing := &recordingBilling{completed: make(chan billingCompletion, 1)}
		s.billing = billing
		s.imageFactory = func(string, string) (imagegen.Generator, error) {
			t.Fatal("invalid lite request reached generator")
			return nil, nil
		}
		ctx := testWorkflowContext()
		wf, _ := s.Create(ctx, "Lite")
		prompt := "生成图片"
		node := NodeDTO{ID: "lite", Role: roleImage, IO: true, Model: "route-image:" + model, Image: &ImageConfigDTO{Prompt: &prompt, Resolution: resolution}}
		if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "Lite", Nodes: []NodeDTO{node}}); err != nil {
			t.Fatal(err)
		}
		if err := s.GenerateImage(ctx, wf.Workflow.ID, node.ID); err == nil || !strings.Contains(err.Error(), "1K") {
			t.Fatal("invalid lite draft accepted", err)
		}
		stored, _ := s.ImageGeneration(ctx, wf.Workflow.ID, node.ID)
		if billing.begun != "" || stored.ImageGeneration != nil || stored.Image.Resolution != resolution {
			t.Fatal("invalid lite request charged, enqueued, or silently downgraded")
		}
	}
}

func TestGeminiPricingUsesSuccessfulRequestWithoutTokenEstimates(t *testing.T) {
	account := pricingAccount{Protocol: imagegen.ProtocolTasks, Models: documentedImageModels}
	rows := accountPricingRows(context.Background(), account)
	for _, row := range rows {
		if !strings.HasPrefix(row.Model, "gemini-") {
			continue
		}
		if row.Mode != "per_request" || !reflect.DeepEqual(row.BillingModes, []string{"per_request"}) || row.Price != nil {
			t.Fatal("incorrect default or invented price", row)
		}
		price := modelPrice{Mode: "per_request", UnitPrice: "0.123456"}
		if err := validateModelPricingRow(price, row); err != nil {
			t.Fatal("upstream unavailable blocks retail pricing", err)
		}
		if err := validateModelPricingRow(modelPrice{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}, row); err == nil {
			t.Fatal("unsupported Gemini token tariff accepted")
		}
		charged := price.Receipt(meter.Usage{Status: "succeeded", TaskID: "image_1"})
		if !charged.Settled || charged.ActualCost != "0.123456" || charged.InputTokens != nil || charged.OutputTokens != nil {
			t.Fatal("fixed success price did not settle without invented tokens", charged)
		}
	}
}

func TestImageFallbackCapabilitiesUseIntersection(t *testing.T) {
	a := &contract.ImageCapabilitiesDTO{Resolutions: []string{"1K", "2K", "4K"}, AspectRatios: []string{"1:1", "16:9"}, Qualities: []string{"standard", "hd"}, MaxReferences: 14, DefaultResolution: "1K", DefaultQuality: "standard"}
	b := &contract.ImageCapabilitiesDTO{Resolutions: []string{"1K"}, AspectRatios: []string{"1:1"}, Qualities: []string{}, MaxReferences: 7, DefaultResolution: "1K"}
	c := intersectImageCapabilities(intersectImageCapabilities(nil, a), b)
	if !reflect.DeepEqual(c.Resolutions, []string{"1K"}) || !reflect.DeepEqual(c.AspectRatios, []string{"1:1"}) || len(c.Qualities) != 0 || c.DefaultQuality != "" || c.MaxReferences != 7 || len(a.Resolutions) != 3 {
		t.Fatal("unsafe union or mutated driver capabilities", c)
	}
}

func TestImageFallbackIntersectsResolutionRatioPairsWithoutMutatingSource(t *testing.T) {
	a := &contract.ImageCapabilitiesDTO{Resolutions: []string{"1K", "2K"}, AspectRatios: []string{"1:1", "16:9"}, AspectRatiosByResolution: map[string][]string{"1K": {"1:1"}, "2K": {"1:1", "16:9"}}}
	b := &contract.ImageCapabilitiesDTO{Resolutions: []string{"1K", "2K"}, AspectRatios: []string{"1:1", "16:9"}, AspectRatiosByResolution: map[string][]string{"2K": {}}}
	for _, pair := range [][2]*contract.ImageCapabilitiesDTO{{a, b}, {b, a}} {
		got := intersectImageCapabilities(intersectImageCapabilities(nil, pair[0]), pair[1])
		if !reflect.DeepEqual(got.AspectRatiosByResolution["1K"], []string{"1:1"}) || len(got.AspectRatiosByResolution["2K"]) != 0 {
			t.Fatal("unsafe combination union", got)
		}
		got.AspectRatiosByResolution["1K"][0] = "changed"
	}
	if a.AspectRatiosByResolution["1K"][0] != "1:1" {
		t.Fatal("mutated source")
	}
}
