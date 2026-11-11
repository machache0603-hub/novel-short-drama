package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/providerfail"
	"bytes"
	"context"
	"errors"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

type imageQuoteBilling struct {
	recordingBilling
	quoteMu                                           sync.Mutex
	begins, reserves, observations                    []meter.Usage
	unknownBegins, unknownReserves, finishes, refunds int
	rejectReserve                                     func(meter.Usage) error
}

func (b *imageQuoteBilling) Begin(context.Context, int64, string, string) error {
	b.quoteMu.Lock()
	defer b.quoteMu.Unlock()
	b.unknownBegins++
	return nil
}
func (b *imageQuoteBilling) BeginQuoted(_ context.Context, _ int64, _, _ string, q meter.Usage) error {
	b.quoteMu.Lock()
	defer b.quoteMu.Unlock()
	b.begins = append(b.begins, q)
	return nil
}
func (b *imageQuoteBilling) Reserve(_ context.Context, _ int64, _ string, q meter.Usage) error {
	b.quoteMu.Lock()
	defer b.quoteMu.Unlock()
	b.reserves = append(b.reserves, q)
	if b.rejectReserve != nil {
		return b.rejectReserve(q)
	}
	return nil
}
func (b *imageQuoteBilling) ReserveUnknown(_ context.Context, _ int64, _ string, q meter.Usage) error {
	b.quoteMu.Lock()
	defer b.quoteMu.Unlock()
	b.unknownReserves++
	b.reserves = append(b.reserves, q)
	return nil
}
func (b *imageQuoteBilling) Observe(_ context.Context, _ int64, _ string, q meter.Usage) error {
	b.quoteMu.Lock()
	defer b.quoteMu.Unlock()
	b.observations = append(b.observations, q)
	return nil
}
func (b *imageQuoteBilling) Finish(context.Context, int64, string) error {
	b.quoteMu.Lock()
	defer b.quoteMu.Unlock()
	b.finishes++
	return nil
}
func (b *imageQuoteBilling) Refund(context.Context, int64, string) (meter.Usage, error) {
	b.quoteMu.Lock()
	defer b.quoteMu.Unlock()
	b.refunds++
	return meter.Usage{Status: "not_billed", Settled: true, ActualCost: "0"}, nil
}

func TestImageQuotedConcurrentJobsReserveBeforeNetworkAndSettleResolutionPrice(t *testing.T) {
	s, _ := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
	s.imageModels.managed[0].Prices["gpt-image-2"] = modelPrice{Mode: "per_request", ResolutionPrices: map[string]string{"1K": "0.1", "2K": "0.2", "4K": "0.3"}}
	b := &imageQuoteBilling{}
	s.billing = b
	entered, release := make(chan struct{}, 2), make(chan struct{})
	s.imageFactory = func(string, string) (imagegen.Generator, error) {
		return submissionTestGenerator{func(ctx context.Context) (imagegen.MediaDTO, error) {
			b.quoteMu.Lock()
			reserved := len(b.begins) > 0 && len(b.reserves) > 0 && b.unknownBegins == 0
			b.quoteMu.Unlock()
			if !reserved {
				return imagegen.MediaDTO{}, errors.New("network before quote")
			}
			entered <- struct{}{}
			<-release
			// The upstream does not return a resolution or the site's selling price.
			if err := meter.Observe(ctx, meter.Usage{Status: "succeeded", Settled: true, ActualCost: "0.01"}); err != nil {
				return imagegen.MediaDTO{}, err
			}
			return imagegen.MediaDTO{Name: "image.png", Mime: "image/png", Data: []byte("image")}, nil
		}}, nil
	}
	ctx := testWorkflowContext()
	workflows := []string{}
	for range 2 {
		wf, node := makeSubmissionNode(t, s)
		f, _ := s.loadDefinition(ctx, wf)
		f.Workflow.Nodes[0].Image.Resolution = "4K"
		if err := s.storeDefinition(ctx, f); err != nil {
			t.Fatal(err)
		}
		if err := s.GenerateImage(ctx, wf, node); err != nil {
			t.Fatal(err)
		}
		workflows = append(workflows, wf)
	}
	for range 2 {
		select {
		case <-entered:
		case <-time.After(3 * time.Second):
			close(release)
			t.Fatal("affordable second image did not reach its reserved request")
		}
	}
	b.quoteMu.Lock()
	if len(b.begins) != 2 || len(b.reserves) != 2 || b.unknownBegins != 0 {
		t.Error("known images opened unknown holds", b.begins, b.reserves)
	}
	for _, q := range b.begins {
		if q.EstimatedCost != "0.3" || q.Resolution != "4K" || q.Settled || q.ActualCost != "" {
			t.Error("invalid initial quote", q)
		}
	}
	b.quoteMu.Unlock()
	close(release)
	for _, wf := range workflows {
		n := waitDelivered(t, s, wf, "image")
		if n.ImageGeneration.Usage.ActualCost != "0.3" || n.ImageGeneration.Usage.Resolution != "4K" {
			t.Fatal("tiered site price lost at settlement", n.ImageGeneration.Usage)
		}
	}
}

func TestImageFallbackChecksNewQuoteBeforeSubmission(t *testing.T) {
	for _, unknown := range []bool{false, true} {
		t.Run(map[bool]string{false: "expensive_rejected", true: "unknown_clears_previous_quote"}[unknown], func(t *testing.T) {
			s, g := routeFixture(t)
			for i := range s.imageModels.managed {
				s.imageModels.managed[i].Protocol = imagegen.ProtocolTasks
			}
			s.imageModels.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_request", UnitPrice: "0.3"}}
			secondPrice := modelPrice{Mode: "per_request", UnitPrice: "8"}
			if unknown {
				secondPrice = modelPrice{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}
			}
			s.imageModels.managed[1].Prices = map[string]modelPrice{g.Model: secondPrice}
			insufficient := errors.New("insufficient available balance")
			b := &imageQuoteBilling{rejectReserve: func(q meter.Usage) error {
				if q.EstimatedCost == "8" {
					return insufficient
				}
				return nil
			}}
			s.billing = b
			var quotes []meter.Usage
			secondCalls := 0
			s.imageFactory = func(base, _ string) (imagegen.Generator, error) {
				return submissionTestGenerator{func(context.Context) (imagegen.MediaDTO, error) {
					if strings.Contains(base, "a.example") {
						return imagegen.MediaDTO{}, providerfail.HTTP(401, true)
					}
					secondCalls++
					if len(quotes) != 2 || quotes[1].EstimatedCost != "" || quotes[1].PricingMode != "per_token" {
						t.Error("old quote survived unknown route", quotes)
					}
					return imagegen.MediaDTO{}, nil
				}}, nil
			}
			_, err := (routedImage{s: s, model: g.Model, userID: 1, billingID: "image_job", replaceQuote: func(q meter.Usage) { quotes = append(quotes, q) }}).Generate(context.Background(), imagegen.RequestDTO{Prompt: "test", Resolution: "4K"})
			if unknown {
				if err != nil || secondCalls != 1 || b.unknownReserves != 1 {
					t.Fatal("unknown route not conservatively reserved", err, secondCalls, b.unknownReserves)
				}
			} else if !errors.Is(err, insufficient) || secondCalls != 0 || len(b.reserves) != 2 {
				t.Fatal("expensive fallback submitted without funds", err, secondCalls, b.reserves)
			}
		})
	}
}

func TestImagePausedSubmissionRestoresOriginalQuoteWithoutResumingOrSettlement(t *testing.T) {
	s := submissionService(t)
	ctx := testWorkflowContext()
	r := seedSubmission(t, s, "")
	r.Price = &domain.ImageSubmissionPrice{Mode: "per_request", UnitPrice: "0.3"}
	r.Submission.Body = []byte(`{"model":"gpt-image-2","prompt":"original","size":"3840x2160"}`)
	r.Delivery.Version.Params = &ImageConfigDTO{Resolution: "4K", Quality: "max"}
	if err := s.imageSubmissions.Save(ctx, r); err != nil {
		t.Fatal(err)
	}
	f, _ := s.loadDefinition(ctx, r.Delivery.WorkflowID)
	f.Workflow.Nodes[0].ImageGeneration.Paused = true
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	s.imageModels.managed[0].Prices["gpt-image-2"] = modelPrice{Mode: "per_request", UnitPrice: "9"}
	b := &imageQuoteBilling{}
	s.billing = b
	s.imageResumeTask = func(context.Context, contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		t.Error("paused request resumed")
		return imagegen.MediaDTO{}, errors.New("must remain paused")
	}
	s.resumeImageSubmissions()
	s.resumeImageSubmissions()
	s.imageDeliveryWG.Wait()
	items, err := s.imageSubmissions.List(ctx)
	if err != nil || len(items) != 1 {
		t.Fatal(err, items)
	}
	got := items[0]
	if !bytes.Equal(got.Submission.Body, r.Submission.Body) || !reflect.DeepEqual(got.Submission, r.Submission) || !reflect.DeepEqual(got.Price, r.Price) || got.Delivery.ID != r.Delivery.ID {
		t.Fatal("restoration changed original request or tariff")
	}
	f, _ = s.loadDefinition(ctx, r.Delivery.WorkflowID)
	if !f.Workflow.Nodes[0].ImageGeneration.Paused || f.Workflow.Nodes[0].ImageGeneration.Status != "running" {
		t.Fatal("restoration changed pause/status")
	}
	if len(b.observations) != 1 || b.finishes != 0 || b.refunds != 0 || len(b.begins) != 0 || b.unknownBegins != 0 {
		t.Fatal("restoration performed new billing or resumed", b)
	}
	q := b.observations[0]
	if q.Status != "pending" || q.EstimatedCost != "0.3" || q.Resolution != "4K" || q.CostSource != "configured_price" || q.PricingMode != "per_request" || q.UnitPrice != "0.3" || q.Settled || q.ActualCost != "" || q.TaskID != "" {
		t.Fatal("incorrect repair quote", q)
	}
	if got.Delivery.Usage == nil || got.Delivery.Usage.EstimatedCost != "0.3" {
		t.Fatal("quote not checkpointed")
	}
}

func TestImageQuoteRecoveryKeepsUnknownAndSettledLiabilities(t *testing.T) {
	for _, r := range []domain.ImageSubmission{
		{},
		{Price: &domain.ImageSubmissionPrice{Mode: "per_token", InputPrice: "1", OutputPrice: "2"}},
		{Price: &domain.ImageSubmissionPrice{Mode: "per_request", ResolutionPrices: map[string]string{"1K": "0.1"}}, Submission: contract.ImageTaskSubmission{Body: []byte(`{"size":"auto"}`)}},
		{Price: &domain.ImageSubmissionPrice{Mode: "per_request", UnitPrice: "0.3"}, Delivery: domain.ImageDelivery{Usage: &meter.Usage{Settled: true, ActualCost: "0.3"}}},
		{Price: &domain.ImageSubmissionPrice{Mode: "per_request", UnitPrice: "0.3"}, TerminalError: "rejected"},
	} {
		s := newTestService(t)
		b := &imageQuoteBilling{}
		s.billing = b
		if err := s.restoreImageQuote(testWorkflowContext(), &r); err != nil || len(b.observations) != 0 {
			t.Fatal("uncertain or final charge repriced", r, err)
		}
	}
	r := domain.ImageSubmission{Submission: contract.ImageTaskSubmission{Body: []byte(`{"size":"1792x1024"}`)}, Delivery: domain.ImageDelivery{Version: ImageVersionDTO{Params: &ImageConfigDTO{Resolution: "1K"}}}}
	if got := imageSubmissionResolution(r); got != "2K" {
		t.Fatal("wire size must determine historical tier, not UI label", got)
	}
}

func TestDeletedImageNodeStillDeliversAndSettlesNormally(t *testing.T) {
	s, _ := parameterImageService(t, imagegen.ProtocolTasks, "gpt-image-2")
	s.imageModels.managed[0].Prices["gpt-image-2"] = modelPrice{Mode: "per_request", ResolutionPrices: map[string]string{"1K": "0.1", "2K": "0.2", "4K": "0.3"}}
	b := &imageQuoteBilling{}
	s.billing = b
	entered, release := make(chan struct{}, 1), make(chan struct{})
	s.imageFactory = func(string, string) (imagegen.Generator, error) {
		return submissionTestGenerator{func(ctx context.Context) (imagegen.MediaDTO, error) {
			entered <- struct{}{}
			<-release
			return imagegen.MediaDTO{Name: "image.png", Mime: "image/png", Data: []byte("image")}, nil
		}}, nil
	}
	ctx := testWorkflowContext()
	wf, node := makeSubmissionNode(t, s)
	if err := s.GenerateImage(ctx, wf, node); err != nil {
		t.Fatal(err)
	}
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("image request not started")
	}
	// 生成中删除任务块（用户选择：继续出图并存资产库，正常结算）。
	f, _ := s.loadDefinition(ctx, wf)
	f.Workflow.Nodes = nil
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	close(release)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		b.quoteMu.Lock()
		done := b.finishes+b.refunds > 0
		b.quoteMu.Unlock()
		if done {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	b.quoteMu.Lock()
	defer b.quoteMu.Unlock()
	if b.finishes != 1 || b.refunds != 0 {
		t.Fatalf("deleted image node must settle normally: finishes=%d refunds=%d", b.finishes, b.refunds)
	}
}
