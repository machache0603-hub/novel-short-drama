package app

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
)

type externalTestBilling struct {
	begins, refunds, finishes int
	initialQuotes             []meter.Usage
	reserved                  []meter.Usage
	receipts                  []meter.Usage
	reserveErr                error
}

func (b *externalTestBilling) Begin(context.Context, int64, string, string) error {
	b.begins++
	return nil
}
func (b *externalTestBilling) BeginQuoted(_ context.Context, _ int64, _, _ string, quote meter.Usage) error {
	b.begins++
	b.initialQuotes = append(b.initialQuotes, quote)
	return nil
}
func (b *externalTestBilling) Observe(_ context.Context, _ int64, _ string, u meter.Usage) error {
	b.receipts = append(b.receipts, u)
	return nil
}
func (b *externalTestBilling) Reserve(_ context.Context, _ int64, _ string, u meter.Usage) error {
	b.reserved = append(b.reserved, u)
	return b.reserveErr
}
func (b *externalTestBilling) Refund(context.Context, int64, string) (meter.Usage, error) {
	b.refunds++
	return meter.Usage{Status: "failed", Settled: true, ActualCost: "0"}, nil
}
func (b *externalTestBilling) Finish(context.Context, int64, string) error {
	b.finishes++
	return nil
}

type externalTestAssets struct {
	files map[string]AssetFile
	saved []string
	fail  bool
	deny  string
}

func (a *externalTestAssets) ReadAsset(ctx context.Context, id string) (AssetFile, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.ID != 1 || id == a.deny {
		return AssetFile{}, errors.New("forbidden")
	}
	file, ok := a.files[id]
	if !ok {
		return AssetFile{}, errors.New("missing")
	}
	return file, nil
}
func (a *externalTestAssets) SaveAsset(_ context.Context, dir, name string, data []byte) (string, string, error) {
	if a.fail {
		return "", "", errors.New("storage failed")
	}
	id := fmt.Sprintf("asset_%d", len(a.saved))
	a.saved = append(a.saved, dir+"/"+name)
	a.files[id] = AssetFile{Name: name, Data: data, Mime: http.DetectContentType(data)}
	return id, name, nil
}

type externalTestGenerator struct {
	videoGenerator
	generate func(context.Context, videoRequest) (mediaOutput, int, error)
}

func (g externalTestGenerator) Modes() ([]contract.VideoModeDTO, string) {
	return g.videoGenerator.(interface {
		Modes() ([]contract.VideoModeDTO, string)
	}).Modes()
}
func (g externalTestGenerator) ValidateConfig(ctx context.Context) error {
	return videoConfigError(ctx, g.videoGenerator)
}
func (g externalTestGenerator) ValidateParams(ctx context.Context, p videoParams) error {
	return g.videoGenerator.(interface {
		ValidateParams(context.Context, videoParams) error
	}).ValidateParams(ctx, p)
}
func (g externalTestGenerator) GenerateVideo(ctx context.Context, r videoRequest) (mediaOutput, int, error) {
	return g.generate(ctx, r)
}

func externalFixture(t *testing.T, protocol, model string) (*service, modelRoute, *externalTestBilling, *externalTestAssets) {
	t.Helper()
	s := newTestService(t)
	s.resolveVideo = nil
	s.routes = &routeRegistry{Path: filepath.Join(t.TempDir(), "routes.json")}
	g, err := s.routes.Save(context.Background(), modelRoute{Kind: "video", Model: model, Name: "Public video", Enabled: true, Threshold: 5, Members: []routeMember{{Provider: "external", Priority: 1}}})
	if err != nil {
		t.Fatal(err)
	}
	base := "https://upstream.example.com"
	if protocol == yihong.Protocol {
		base = "https://yihongapi.com"
	}
	s.videoModels.managed = []managedVideoProvider{{ID: "external", Name: "private provider", Base: base, Key: "sk-private-fixture-key", PublicBase: "https://app.example.com", Protocol: protocol, Enabled: true, Models: []string{model}, Prices: map[string]modelPrice{model: {Mode: "per_second", UnitPrice: "0.25"}}}}
	s.videoModels.routes = s.routes
	s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 1, PerProvider: 1})
	billing := &externalTestBilling{}
	s.billing = billing
	assets := &externalTestAssets{files: map[string]AssetFile{}}
	s.assets, s.assetSink = assets, assets
	s.videoLinks = newVideoAssetLinks(assets)
	s.usage, err = repository.NewUsageStore(context.Background(), filepath.Join(t.TempDir(), "usage"), nil)
	if err != nil {
		t.Fatal(err)
	}
	return s, g, billing, assets
}

func externalFactory(generate func(context.Context, videoRequest) (mediaOutput, int, error)) externalVideoFactory {
	return func(p routeTarget, model string) videoGenerator {
		return externalTestGenerator{videoGenerator: routeVideoGenerator(p, model), generate: generate}
	}
}

func externalRequest() ExternalVideoRequest {
	return ExternalVideoRequest{TaskID: "video_public_1", Model: "stable-seedance", Prompt: "A cat walks", Duration: 5, Resolution: "720p"}
}

func TestExternalVideoSnapshotBillingStorageAndUsage(t *testing.T) {
	ctx := testWorkflowContext()
	s, group, billing, assets := externalFixture(t, videotasks.Protocol, "seedance-2.0-fast")
	calls := 0
	prepared, err := s.prepareExternalVideo(ctx, "route-video:"+group.Model, externalRequest(), externalFactory(func(ctx context.Context, r videoRequest) (mediaOutput, int, error) {
		calls++
		if len(billing.initialQuotes) != 1 || billing.initialQuotes[0].EstimatedCost != "1.250000" ||
			len(billing.reserved) != 1 || billing.reserved[0].EstimatedCost != "1.250000" || r.Params.DurationSec != 5 {
			t.Fatal("paid request started without immutable local quote", billing.reserved)
		}
		// Native drivers can report no duration/resolution; bridge supplies
		// the accepted request's dimensions before applying the local price.
		if e := meter.Observe(ctx, meter.Usage{TaskID: "private_upstream_task", Status: "succeeded"}); e != nil {
			return mediaOutput{}, 0, e
		}
		return mediaOutput{Mime: "video/mp4", Data: []byte("mp4 fixture")}, 0, nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	if s.routes.AdminView(group).ActiveRequests != 1 {
		t.Fatal("admission does not include queued public job")
	}
	s.videoModels.managed[0].Prices[group.Model] = modelPrice{Mode: "per_second", UnitPrice: "999"}
	group.Enabled = false
	if _, err := s.routes.Save(ctx, group); err != nil {
		t.Fatal(err)
	}
	state := ""
	result, err := prepared.Run(ctx, func(v string) { state = v })
	if err != nil || result.AssetID == "" || result.Mime != "video/mp4" || state != "in_progress" {
		t.Fatal(result, err, state)
	}
	if calls != 1 || billing.finishes != 1 || billing.refunds != 0 || billing.receipts[len(billing.receipts)-1].ActualCost != "1.250000" || len(assets.saved) != 1 {
		t.Fatal(calls, billing, assets.saved)
	}
	if s.routes.AdminView(group).ActiveRequests != 0 {
		t.Fatal("admission leaked")
	}
	if _, err = prepared.Run(ctx, nil); err == nil || calls != 1 {
		t.Fatal("duplicate paid execution was allowed")
	}
	prepared.Release()
	page, err := s.usage.List(ctx, domain.UsageFilter{})
	if err != nil || page.Total != 1 || page.List[0].RunID != externalRequest().TaskID || page.List[0].Status != "succeeded" || !page.List[0].WalletTracked {
		t.Fatal(page, err)
	}
}

func TestExternalVideoRejectsBeforeBillingAndRefundsPostAdmissionFailures(t *testing.T) {
	for _, bad := range []ExternalVideoRequest{
		{TaskID: "task", Prompt: "x", Duration: 31},
		{TaskID: "task", Prompt: "x", Resolution: "4k"},
		{TaskID: "task", Prompt: "x", Mode: "frames"},
		{TaskID: "task", Prompt: "x", Media: []ExternalVideoMedia{{Type: "reference_image", URL: "http://public.example/a"}}},
		{TaskID: "task", Prompt: "x", Media: []ExternalVideoMedia{{Type: "reference_image", URL: "https://127.0.0.1/a"}}},
		{TaskID: "task", Prompt: "x", Media: []ExternalVideoMedia{{Type: "reference_image", FileID: "missing"}}},
		{TaskID: "task", Prompt: "x", Media: []ExternalVideoMedia{{Type: "reference_audio", URL: "https://media.example/a.mp3"}}},
		{TaskID: "task", Prompt: "x", CameraMovement: "fixed"},
	} {
		s, group, billing, _ := externalFixture(t, videotasks.Protocol, "seedance-2.0-fast")
		if p, err := s.prepareExternalVideo(testWorkflowContext(), "route-video:"+group.Model, bad, nil); err == nil {
			p.Release()
			t.Fatal("invalid request accepted", bad)
		}
		if billing.begins != 0 || s.routes.AdminView(group).ActiveRequests != 0 {
			t.Fatal("invalid request consumed funds/admission")
		}
	}
	for _, failure := range []string{"balance", "generation", "save"} {
		t.Run(failure, func(t *testing.T) {
			ctx := testWorkflowContext()
			s, group, billing, assets := externalFixture(t, videotasks.Protocol, "seedance-2.0-fast")
			if failure == "balance" {
				billing.reserveErr = errors.New("insufficient")
			}
			assets.fail = failure == "save"
			calls := 0
			p, err := s.prepareExternalVideo(ctx, "route-video:"+group.Model, externalRequest(), externalFactory(func(context.Context, videoRequest) (mediaOutput, int, error) {
				calls++
				if failure == "generation" {
					return mediaOutput{}, 0, errors.New("upstream failure")
				}
				return mediaOutput{Mime: "video/mp4", Data: []byte("fixture")}, 0, nil
			}))
			if err != nil {
				t.Fatal(err)
			}
			if _, err = p.Run(ctx, nil); err == nil || billing.refunds != 1 || billing.finishes != 0 || failure == "balance" && calls != 0 {
				t.Fatal(err, billing, calls)
			}
		})
	}
}

func TestExternalVideoReleaseAndCancelledQueueNeverSubmit(t *testing.T) {
	ctx := testWorkflowContext()
	s, group, billing, _ := externalFixture(t, videotasks.Protocol, "seedance-2.0-fast")
	p, err := s.prepareExternalVideo(ctx, "route-video:"+group.Model, externalRequest(), nil)
	if err != nil {
		t.Fatal(err)
	}
	p.Release()
	p.Release()
	if _, err = p.Run(ctx, nil); err == nil || s.routes.AdminView(group).ActiveRequests != 0 || billing.begins != 0 {
		t.Fatal("released task was run")
	}
	input := externalRequest()
	input.TaskID = "public_second"
	p, err = s.prepareExternalVideo(ctx, "route-video:"+group.Model, input, nil)
	if err != nil {
		t.Fatal(err)
	}
	release, err := s.slots.acquire(ctx, 1, "")
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err = p.Run(cancelled, nil); !errors.Is(err, context.Canceled) || billing.begins != 0 || s.routes.AdminView(group).ActiveRequests != 0 {
		t.Fatal(err, billing)
	}
}

func externalPNG(t *testing.T) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 320, 320))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestExternalVideoMediaMappingSignedLinksAndPrivateUploads(t *testing.T) {
	for _, protocol := range []string{videotasks.Protocol, seedance.Protocol, yihong.Protocol} {
		t.Run(protocol, func(t *testing.T) {
			model := "seedance-2.5"
			if protocol == yihong.Protocol {
				model = "seedance2.5 super"
			}
			s, group, _, assets := externalFixture(t, protocol, model)
			assets.files["first"] = AssetFile{Name: "a.png", Data: externalPNG(t)}
			assets.files["last"] = AssetFile{Name: "b.png", Data: externalPNG(t)}
			input := externalRequest()
			input.Media = []ExternalVideoMedia{{Type: "last_frame", FileID: "last"}, {Type: "first_frame", FileID: "first"}}
			ctx := testWorkflowContext()
			p, err := s.prepareExternalVideo(ctx, "route-video:"+group.Model, input, externalFactory(func(ctx context.Context, r videoRequest) (mediaOutput, int, error) {
				if r.Params.Mode != "frames" || r.Params.FirstFrameAssetID != "first" || r.Params.LastFrameAssetID != "last" || len(r.Images) != 2 {
					t.Fatal("frame identity lost", r)
				}
				for _, media := range r.Images {
					if protocol == yihong.Protocol {
						if len(media.Data) == 0 || media.URL != "" {
							t.Fatal("YiHong should upload authenticated file bytes")
						}
						continue
					}
					if len(media.Data) != 0 || !strings.HasPrefix(media.URL, "https://app.example.com/api/video-reference/file?") {
						t.Fatal("native driver requires signed local reference")
					}
					link, _ := url.Parse(media.URL)
					payload, _, _ := strings.Cut(link.Query().Get("token"), ".")
					raw, _ := base64.RawURLEncoding.DecodeString(payload)
					var grant mediaGrant
					_ = json.Unmarshal(raw, &grant)
					if grant.User != 1 || grant.Asset != media.AssetID {
						t.Fatal("bad scoped asset grant", grant)
					}
				}
				_ = meter.Observe(ctx, meter.Usage{TaskID: "upstream", Status: "succeeded"})
				return mediaOutput{Mime: "video/mp4", Data: []byte("mp4 fixture")}, 0, nil
			}))
			if err != nil {
				t.Fatal(err)
			}
			if _, err = p.Run(ctx, nil); err != nil {
				t.Fatal(err)
			}
		})
	}
}

type externalRoundTrip func(*http.Request) (*http.Response, error)

func (f externalRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestExternalDownloadSSRFSizeMIMEAndNoCredentials(t *testing.T) {
	calls := 0
	client := &http.Client{Transport: externalRoundTrip(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Fatal("credential forwarded")
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"image/png"}}, Body: io.NopCloser(strings.NewReader("not a PNG")), ContentLength: -1}, nil
	})}
	for _, raw := range []string{"http://example.com", "https://127.0.0.1", "https://[::1]", "https://x.local", "https://user:password@example.com"} {
		if _, err := externalDownloadMedia(context.Background(), client, raw, 100); err == nil {
			t.Fatal("unsafe URL allowed", raw)
		}
	}
	if calls != 0 {
		t.Fatal("unsafe URL reached transport")
	}
	data, err := externalDownloadMedia(context.Background(), client, "https://files.example.com/file", 100)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = externalValidateMedia("reference_image", data); err == nil {
		t.Fatal("trusted MIME header without inspecting file")
	}
	if _, err = externalDownloadMedia(context.Background(), client, "https://files.example.com/file", 2); err == nil {
		t.Fatal("chunked oversize allowed")
	}
	public := netguard.NewPublicHTTPClient(0)
	defer public.CloseIdleConnections()
	if err = public.CheckRedirect(nil, nil); err != http.ErrUseLastResponse {
		t.Fatal("untrusted reference redirects followed")
	}
}

func TestExternalVideoCapabilitiesRequirePublishedPricedSeedance(t *testing.T) {
	ctx := testWorkflowContext()
	s, group, _, _ := externalFixture(t, yihong.Protocol, "seedance-2.0-mini-deal")
	routes, err := s.externalVideoRoutes(ctx)
	if err != nil || len(routes) != 1 {
		t.Fatal(routes, err)
	}
	raw, _ := json.Marshal(routes)
	if strings.Contains(string(raw), "sk-private") || strings.Contains(string(raw), "https://") || strings.Contains(string(raw), `"workflow"`) {
		t.Fatal("private provider data in capabilities")
	}
	input := externalRequest()
	input.Duration = 15
	input.Resolution = "480p"
	if p, err := s.prepareExternalVideo(ctx, routes[0].Ref, input, nil); err == nil {
		p.Release()
		t.Fatal("mini-deal accepted 15 seconds")
	}
	delete(s.videoModels.managed[0].Prices, group.Model)
	routes, err = s.externalVideoRoutes(ctx)
	if err != nil || len(routes) != 0 {
		t.Fatal("unpriced route published", routes, err)
	}
}

func TestExternalVideoAllConfiguredSeedanceFamiliesAcceptTheirDefaults(t *testing.T) {
	for _, family := range []struct {
		protocol string
		models   []string
	}{
		{seedance.Protocol, append(append([]string{}, seedance.Models...), seedance.SupportedModels...)},
		{videotasks.Protocol, videotasks.Models},
		{yihong.Protocol, yihong.Models},
		{miaowu.Protocol, miaowu.Models()},
	} {
		for _, model := range family.models {
			if !strings.Contains(strings.ToLower(model), "seedance") {
				continue
			}
			t.Run(family.protocol+"/"+model, func(t *testing.T) {
				s, group, _, _ := externalFixture(t, family.protocol, model)
				if family.protocol == miaowu.Protocol {
					p := &s.videoModels.managed[0]
					p.Base, p.SyncedAt = "https://api.miaowuai.store", "2026-10-20T00:00:00Z"
					p.Catalog = fixtureMiaowuCatalog([]string{model})
					p.Prices[model] = miaowuDocumentPrice(model)
				}
				input := externalRequest()
				input.Duration, input.Resolution = 0, ""
				prepared, err := s.prepareExternalVideo(testWorkflowContext(), "route-video:"+group.Model, input, nil)
				if err != nil {
					t.Fatal(err)
				}
				prepared.Release()
			})
		}
	}
}

func TestExternalVideoAcceptedUnknownResultIsInterrupted(t *testing.T) {
	s, group, billing, _ := externalFixture(t, videotasks.Protocol, "seedance-2.0-fast")
	ctx := testWorkflowContext()
	p, err := s.prepareExternalVideo(ctx, "route-video:"+group.Model, externalRequest(), externalFactory(func(ctx context.Context, _ videoRequest) (mediaOutput, int, error) {
		if e := meter.Observe(ctx, meter.Usage{TaskID: "private_remote_id", Status: "running"}); e != nil {
			return mediaOutput{}, 0, e
		}
		return mediaOutput{}, 0, context.DeadlineExceeded
	}))
	if err != nil {
		t.Fatal(err)
	}
	_, err = p.Run(ctx, nil)
	var public *ExternalVideoError
	if !errors.As(err, &public) || public.Code != "task_interrupted" || strings.Contains(err.Error(), "private_remote_id") || billing.refunds != 1 {
		t.Fatal(err, billing)
	}
}

func TestExternalVideoPanicReleasesBillingAndAdmission(t *testing.T) {
	s, group, billing, _ := externalFixture(t, videotasks.Protocol, "seedance-2.0-fast")
	ctx := testWorkflowContext()
	p, err := s.prepareExternalVideo(ctx, "route-video:"+group.Model, externalRequest(), externalFactory(func(context.Context, videoRequest) (mediaOutput, int, error) {
		panic("private data")
	}))
	if err != nil {
		t.Fatal(err)
	}
	_, err = p.Run(ctx, nil)
	if err == nil || strings.Contains(err.Error(), "private data") || billing.refunds != 1 || s.routes.AdminView(group).ActiveRequests != 0 {
		t.Fatal(err, billing)
	}
}

func TestExternalMiaowuImageVideoAudioShareStableMapping(t *testing.T) {
	model := "seedance-2.5-pro"
	s, group, _, assets := externalFixture(t, miaowu.Protocol, model)
	provider := &s.videoModels.managed[0]
	provider.Base, provider.SyncedAt = "https://api.miaowuai.store", "2026-10-20T00:00:00Z"
	provider.Catalog = fixtureMiaowuCatalog([]string{model})
	provider.Prices[model] = miaowuDocumentPrice(model)
	assets.files["image"] = AssetFile{Data: externalPNG(t), Name: "image.png"}
	assets.files["audio"] = AssetFile{Data: []byte("RIFF\x10\x00\x00\x00WAVEfmt \x00\x00\x00\x00"), Name: "audio.wav"}
	assets.files["video"] = AssetFile{Data: []byte("\x00\x00\x00\x20ftypmp42\x00\x00\x00\x00mp42isom\x00\x00\x00\x00\x00\x00\x00\x00"), Name: "video.mp4"}
	input := externalRequest()
	input.Media = []ExternalVideoMedia{{Type: "reference_image", FileID: "image"}, {Type: "reference_video", FileID: "video"}, {Type: "reference_audio", FileID: "audio"}}
	ctx := testWorkflowContext()
	p, err := s.prepareExternalVideo(ctx, "route-video:"+group.Model, input, externalFactory(func(ctx context.Context, r videoRequest) (mediaOutput, int, error) {
		if r.Params.Mode != "omni" || len(r.Images) != 1 || len(r.Videos) != 1 || len(r.Audios) != 1 {
			t.Fatal("media type discarded", r)
		}
		for _, media := range []contract.MediaInputDTO{r.Images[0], r.Videos[0], r.Audios[0]} {
			if media.URL == "" || len(media.Data) != 0 || media.AssetID == "" {
				t.Fatal("Miaowu requires signed owned media references", media)
			}
		}
		_ = meter.Observe(ctx, meter.Usage{Status: "succeeded", TaskID: "private_task"})
		return mediaOutput{Mime: "video/mp4", Data: []byte("fixture")}, 0, nil
	}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = p.Run(ctx, nil); err != nil {
		t.Fatal(err)
	}
}

func TestExternalVideoPrepareURLHasNoDownloadUploadOrChargeSideEffects(t *testing.T) {
	s, group, billing, assets := externalFixture(t, yihong.Protocol, "seedance2.5 super")
	input := externalRequest()
	input.Media = []ExternalVideoMedia{{Type: "reference_image", URL: "https://not-resolved.example/picture.png?token=private"}}
	p, err := s.prepareExternalVideo(testWorkflowContext(), "route-video:"+group.Model, input, nil)
	if err != nil {
		t.Fatal(err)
	}
	p.Release()
	if len(assets.saved) != 0 || billing.begins != 0 {
		t.Fatal("admission has paid/upload side effects")
	}
}
