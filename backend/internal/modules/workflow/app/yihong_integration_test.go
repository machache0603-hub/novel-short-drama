package app

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
)

func TestYihongManagedModelsPricesAndReferences(t *testing.T) {
	ctx := testWorkflowContext()
	r := &videoModelRegistry{managedStore: &videoProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}}
	p := managedVideoProvider{Name: "易红", Protocol: yihong.Protocol, Base: "https://yihongapi.com/v1", Key: "sk-test-private", Models: append([]string(nil), yihong.Models...)}
	v, err := r.saveManaged(ctx, "", p)
	if err != nil {
		t.Fatal(err)
	}
	if err = r.enableManaged(ctx, v.ID, true); err != nil {
		t.Fatal(err)
	}
	list := r.List()
	if len(list) != len(yihong.Models) {
		t.Fatal(list)
	}
	for _, m := range list {
		if !m.Ready || m.ReferenceReady == nil || !*m.ReferenceReady || len(m.Modes) < 2 {
			t.Fatal(m)
		}
	}
	raw, _ := json.Marshal(list)
	admin, _ := json.Marshal(r.adminList())
	if strings.Contains(string(raw), p.Key) || strings.Contains(string(admin), p.Key) {
		t.Fatal("key leaked")
	}
	s := newTestService(t)
	s.videoModels = r
	account, err := s.pricingAccount("video", v.ID)
	if err != nil {
		t.Fatal(err)
	}
	rows := accountPricingRows(ctx, account)
	if len(rows) != len(yihong.Models) || rows[0].Mode != "per_second" || rows[0].Price.UnitPrice != "0.38" || rows[1].Price.UnitPrice != "7.00" {
		t.Fatal(rows)
	}
	next := map[string]modelPrice{}
	for key, price := range account.Prices {
		next[key] = price
	}
	next[yihong.Models[0]] = modelPrice{Mode: "per_second", UnitPrice: "0.50"}
	next["seedance-2.0-mini-super"] = modelPrice{Mode: "per_request", UnitPrice: "0.85"}
	if err = s.saveModelPrices(ctx, "video", v.ID, account.revision(), next); err != nil {
		t.Fatal(err)
	}
	p.Key = ""
	if _, err = r.saveManaged(ctx, v.ID, p); err != nil {
		t.Fatal(err)
	}
	loaded, err := r.managedStore.Load(ctx)
	if err != nil || loaded[0].Key != "sk-test-private" || loaded[0].Prices[yihong.Models[0]].UnitPrice != "0.50" || loaded[0].Prices["seedance-2.0-mini-super"].UnitPrice != "0.85" {
		t.Fatal(loaded, err)
	}
	user, _ := ctxutil.CurrentUser(ctx)
	reader := &referenceAssetReader{owner: user.ID, deny: "private"}
	s.assets = reader
	n := NodeDTO{ID: "v", Role: roleVideo, Model: list[0].Ref, Video: &VideoParamsDTO{Mode: "omni"}}
	for i := range 30 {
		n.Attachments = append(n.Attachments, AttachmentDTO{AssetID: strings.Repeat("a", i+1), Name: "图.png", Kind: "img"})
	}
	req := taskRequest(n, "run")
	if err = s.prepareVideoReferences(ctx, n, nil, nil, &req); err != nil {
		t.Fatal(err)
	}
	if len(req.Images) != 30 || len(req.Images[0].Data) == 0 || req.Images[0].URL != "" {
		t.Fatal("assets published instead of prepared for upload")
	}
	n.Attachments = []AttachmentDTO{{AssetID: "private", Kind: "img"}}
	req = taskRequest(n, "run")
	if s.prepareVideoReferences(ctx, n, nil, nil, &req) == nil {
		t.Fatal("foreign asset accepted")
	}
}

func TestYihongRoutesPreservePerSecondReceipts(t *testing.T) {
	s := newTestService(t)
	model := "seedance2.5 super"
	price := yihongDocumentPrice(model)
	s.videoModels.managed = []managedVideoProvider{{ID: "y", Protocol: yihong.Protocol, Base: "https://yihongapi.com", Key: "sk-test", Models: []string{model}, Enabled: true, Prices: map[string]modelPrice{model: price}}}
	s.routes = &routeRegistry{Groups: []modelRoute{{Kind: "video", Name: "Super", Model: model, Enabled: true, Members: []routeMember{{Provider: "y", Priority: 1}}}}}
	s.videoModels.routes = s.routes
	list := s.videoModels.List()
	if len(list) != 1 || list[0].Protocol != yihong.Protocol || !list[0].Ready || !*list[0].ReferenceReady || list[0].Modes[0].DurationMax != 30 {
		t.Fatal(list)
	}
	var actual meter.Usage
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { actual = u; return nil })
	err := s.executeRoute(ctx, "video", model, func(ctx context.Context, p routeTarget) error {
		if err := meter.Observe(ctx, meter.Usage{TaskID: "upstream", Status: "queued", DurationSec: 15}); err != nil {
			return err
		}
		return meter.Observe(ctx, meter.Usage{TaskID: "upstream", Status: "succeeded", DurationSec: 15})
	})
	if err != nil || actual.ActualCost != "5.700000" || !actual.Settled || actual.DurationSec != 15 {
		t.Fatal(actual, err)
	}
}

func TestYihongExtraParameterSnapshots(t *testing.T) {
	off := false
	n := NodeDTO{Video: &VideoParamsDTO{GenerateAudio: &off, CameraMovement: "fixed"}}
	n.ID, n.Role = "v", roleVideo
	s := newTestService(t)
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "易红参数快照")
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "易红参数快照", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	loaded, err := s.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	n = loaded.Workflow.Nodes[0]
	req := taskRequest(n, "run")
	if req.Video.GenerateAudio == nil || *req.Video.GenerateAudio || req.Video.CameraMovement != "fixed" {
		t.Fatal(req.Video)
	}
	snapshot := videoSnapshotDTO("model", &contract.VideoSnapshotDTO{Params: req.Video})
	data, _ := json.Marshal(snapshot)
	if !strings.Contains(string(data), `"generateAudio":false`) || !strings.Contains(string(data), `"cameraMovement":"fixed"`) {
		t.Fatal(string(data))
	}
}

func TestYihongMiniSuperRouteCapabilitiesAndPerRequestBilling(t *testing.T) {
	s := newTestService(t)
	model := "seedance-2.0-mini-super"
	price := yihongDocumentPrice(model)
	if price.Mode != "per_request" || price.UnitPrice != "0.60" {
		t.Fatal(price)
	}
	s.videoModels.managed = []managedVideoProvider{{ID: "y", Protocol: yihong.Protocol, Base: "https://yihongapi.com", Key: "sk-test", Models: []string{model}, Enabled: true, Prices: map[string]modelPrice{model: price}}}
	s.routes = &routeRegistry{Groups: []modelRoute{{Kind: "video", Name: "Mini Super", Model: model, Enabled: true, Members: []routeMember{{Provider: "y", Priority: 1}}}}}
	s.videoModels.routes = s.routes
	list := s.videoModels.List()
	if len(list) != 1 || !list[0].Ready || !*list[0].ReferenceReady || len(list[0].Modes) != 2 {
		t.Fatal(list)
	}
	for _, mode := range list[0].Modes {
		if mode.DurationMin != 15 || mode.DurationMax != 15 || mode.DurationDefault != 15 || len(mode.Resolutions) != 1 || mode.Resolutions[0] != "720p" || len(mode.AspectRatios) != 2 {
			t.Fatal(mode)
		}
	}
	if mode := list[0].Modes[1]; mode.ImageMax != 3 || mode.AudioMax != 1 || mode.VideoMax != 0 {
		t.Fatal(mode)
	}
	var actual meter.Usage
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { actual = u; return nil })
	err := s.executeRoute(ctx, "video", model, func(ctx context.Context, _ routeTarget) error {
		return meter.Observe(ctx, meter.Usage{TaskID: "mini", Status: "succeeded", DurationSec: 15})
	})
	if err != nil || actual.ActualCost != "0.60" || !actual.Settled || actual.DurationSec != 15 {
		t.Fatal(actual, err)
	}
}
