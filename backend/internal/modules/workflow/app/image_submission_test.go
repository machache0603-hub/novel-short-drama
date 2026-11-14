package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/meter"
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type submissionTestGenerator struct {
	generate func(context.Context) (imagegen.MediaDTO, error)
}

func (g submissionTestGenerator) Generate(ctx context.Context, _ imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	return g.generate(ctx)
}

func submissionService(t *testing.T) *service {
	t.Helper()
	s := deliveryService(t)
	var err error
	s.imageSubmissions, err = repository.NewImageSubmissionStore(context.Background(), t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	enableUsage(t, s)
	s.imageModels.managed[0].Prices = map[string]modelPrice{"gpt-image-2": {Mode: "per_request", UnitPrice: "0.25"}}
	return s
}

func makeSubmissionNode(t *testing.T, s *service) (string, string) {
	t.Helper()
	ctx := testWorkflowContext()
	wf, err := s.Create(ctx, "durable image")
	if err != nil {
		t.Fatal(err)
	}
	prompt := "人物：林天"
	n := NodeDTO{ID: "image", Title: "人物 · 林天", Role: roleImage, IO: true, Model: "route-image:gpt-image-2", Image: &ImageConfigDTO{Prompt: &prompt}}
	if err = s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "durable image", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	return wf.Workflow.ID, n.ID
}

func TestImageSubmissionPendingKeepsOriginalRequestTariffAndNoRefund(t *testing.T) {
	s := submissionService(t)
	billing := &recordingBilling{completed: make(chan billingCompletion, 16)}
	s.billing = billing
	ctx := testWorkflowContext()
	wf, node := makeSubmissionNode(t, s)
	source := contract.ImageTaskSubmission{Base: "https://images.example.com", Credential: "secret", IdempotencyKey: "same-key", Body: []byte(`{"model":"gpt-image-2","prompt":"人物：林天"}`)}
	var posts, resumes atomic.Int32
	s.imageFactory = func(string, string) (imagegen.Generator, error) {
		return submissionTestGenerator{func(ctx context.Context) (imagegen.MediaDTO, error) {
			if _, err := contract.CheckpointImageTask(ctx, source); err != nil {
				return imagegen.MediaDTO{}, err
			}
			items, err := s.imageSubmissions.List(ctx)
			if err != nil || len(items) != 1 || !bytes.Equal(items[0].Submission.Body, source.Body) {
				return imagegen.MediaDTO{}, fmt.Errorf("POST before durable record")
			}
			posts.Add(1)
			contract.ReportImageTaskRequestRetry(ctx, contract.ImageTaskRequestEvent{Phase: "submit", Attempt: 1, HTTPStatus: 522, Reason: "http_error", BodyBytes: len(source.Body), RequestWritten: true, RetryDelay: 4 * time.Second})
			source.TaskID = "imgtask_original"
			if _, err = contract.CheckpointImageTask(ctx, source); err != nil {
				return imagegen.MediaDTO{}, err
			}
			if err = meter.Observe(ctx, meter.Usage{TaskID: source.TaskID, Status: "running"}); err != nil {
				return imagegen.MediaDTO{}, err
			}
			return imagegen.MediaDTO{}, &contract.ImageTaskPendingError{Err: errors.New("HTTP 522")}
		}}, nil
	}
	started := make(chan struct{}, 1)
	allow := make(chan struct{})
	s.imageResumeTask = func(ctx context.Context, got contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		if got.Base != source.Base || got.Credential != source.Credential || got.TaskID != source.TaskID || got.IdempotencyKey != source.IdempotencyKey || !bytes.Equal(got.Body, source.Body) {
			return imagegen.MediaDTO{}, fmt.Errorf("original identity changed")
		}
		if resumes.Add(1) == 1 {
			contract.ReportImageTaskRequestRetry(ctx, contract.ImageTaskRequestEvent{Phase: "poll", Attempt: 1, HTTPStatus: 504, Reason: "http_error", RetryDelay: 4 * time.Second})
			return imagegen.MediaDTO{}, errors.New("local usage store temporarily unavailable")
		}
		started <- struct{}{}
		select {
		case <-allow:
		case <-ctx.Done():
			return imagegen.MediaDTO{}, ctx.Err()
		}
		delivery := contract.ImageDeliverySource{Protocol: "image-tasks", Base: got.Base, Credential: got.Credential, TaskID: got.TaskID, URL: got.Base + "/api/v1/image-tasks/" + got.TaskID + "/files/0.png"}
		if err := meter.Observe(ctx, meter.Usage{TaskID: got.TaskID, Status: "succeeded", Settled: true, ActualCost: "0.20"}); err != nil {
			return imagegen.MediaDTO{}, err
		}
		if _, err := contract.CheckpointImageDelivery(ctx, delivery); err != nil {
			return imagegen.MediaDTO{}, err
		}
		items, err := s.imageDeliveries.List(ctx)
		if err != nil || len(items) != 1 || items[0].Usage == nil || !items[0].Usage.Settled || items[0].Usage.ActualCost != "0.25" {
			return imagegen.MediaDTO{}, fmt.Errorf("handoff lost settled receipt")
		}
		return imagegen.MediaDTO{Delivery: &delivery}, nil
	}
	s.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		return imagegen.MediaDTO{Name: "original.png", Mime: "image/png", Data: []byte("original")}, nil
	}
	if err := s.GenerateImage(ctx, wf, node); err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("pending request not resumed")
	}
	state, err := s.ImageGeneration(ctx, wf, node)
	if err != nil || state.ImageGeneration.Status != "running" || state.ImageGeneration.Error != "" {
		t.Fatal("uncertain outcome shown as failure", err, state.ImageGeneration)
	}
	s.imageModels.mu.Lock()
	s.imageModels.managed[0].Key = "new-key"
	s.imageModels.managed[0].Prices["gpt-image-2"] = modelPrice{Mode: "per_request", UnitPrice: "9"}
	s.imageModels.managed[0].ReferenceLimits = &contract.ImageReferenceLimits{MaxReferences: imageLimitValue(1), MaxImageBytes: imageLimitValue(int64(1 << 20)), CompressionThresholdBytes: imageLimitValue(int64(256 << 10)), MaxRequestBytes: imageLimitValue(int64(1 << 20)), AutoCompress: imageLimitValue(false)}
	s.imageModels.mu.Unlock()
	close(allow)
	state = waitDelivered(t, s, wf, node)
	if posts.Load() != 1 || resumes.Load() != 2 || len(state.ImageHistory) != 1 || state.ImageGeneration.Usage.ActualCost != "0.25" {
		t.Fatal("request/history/tariff changed", posts.Load(), resumes.Load(), state.ImageGeneration)
	}
	s.imageDeliveryWG.Wait()
	items, err := s.imageSubmissions.List(ctx)
	if err != nil || len(items) != 0 {
		t.Fatal("submission not retired", err)
	}
	var submitDiagnostic, resumeDiagnostic bool
	for _, record := range usageList(t, s) {
		detail, err := s.usage.Get(ctx, record.ID)
		if err != nil {
			t.Fatal(err)
		}
		for _, event := range detail.Events {
			submitDiagnostic = submitDiagnostic || strings.Contains(event.Message, "提交第 1 次请求未完成") && strings.Contains(event.Message, "HTTP 522")
			resumeDiagnostic = resumeDiagnostic || strings.Contains(event.Message, "查询第 1 次请求未完成") && strings.Contains(event.Message, "HTTP 504")
		}
	}
	if !submitDiagnostic || !resumeDiagnostic {
		t.Fatal("initial or resumed image request lost retry diagnostics", submitDiagnostic, resumeDiagnostic)
	}
	billing.mu.Lock()
	defer billing.mu.Unlock()
	if billing.refundAttempts != 0 {
		t.Fatal("unknown outcome refunded")
	}
}

func TestImageSubmissionExplicitFailureCleansUpAndRefunds(t *testing.T) {
	s := submissionService(t)
	billing := &recordingBilling{completed: make(chan billingCompletion, 16), refundUsage: meter.Usage{Status: "not_billed", Settled: true, ActualCost: "0"}}
	s.billing = billing
	ctx := testWorkflowContext()
	wf, node := makeSubmissionNode(t, s)
	s.imageFactory = func(string, string) (imagegen.Generator, error) {
		return submissionTestGenerator{func(ctx context.Context) (imagegen.MediaDTO, error) {
			_, err := contract.CheckpointImageTask(ctx, contract.ImageTaskSubmission{Base: "https://images.example.com", Credential: "secret", IdempotencyKey: "one-key", Body: []byte(`{"model":"gpt-image-2"}`), TaskID: "imgtask_failed"})
			if err != nil {
				return imagegen.MediaDTO{}, err
			}
			return imagegen.MediaDTO{}, &contract.ImageTaskTerminalError{Err: errors.New("upstream status failed")}
		}}, nil
	}
	s.imageResumeTask = func(context.Context, contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		t.Error("terminal request resumed")
		return imagegen.MediaDTO{}, nil
	}
	if err := s.GenerateImage(ctx, wf, node); err != nil {
		t.Fatal(err)
	}
	for end := time.Now().Add(3 * time.Second); time.Now().Before(end); {
		n, err := s.ImageGeneration(ctx, wf, node)
		if err == nil && n.ImageGeneration.Status == "failed" {
			s.imageDeliveryWG.Wait()
			items, _ := s.imageSubmissions.List(ctx)
			if len(items) != 0 || n.ImageGeneration.Error != "upstream status failed" {
				t.Fatal("failure not finalized")
			}
			billing.mu.Lock()
			refunds := billing.refundAttempts
			billing.mu.Unlock()
			if refunds != 1 {
				t.Fatal("refund should happen once", refunds)
			}
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("terminal failure not finalized")
}

func TestImageSubmissionStartupProtectsUsageAndWalletReconciliation(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	store, err := repository.NewImageSubmissionStore(ctx, filepath.Join(root, "image-submissions"), nil)
	if err != nil {
		t.Fatal(err)
	}
	r := domain.ImageSubmission{Delivery: domain.ImageDelivery{ValidationPolicy: 1, ID: "img_restart", OwnerID: 1, UsageID: "ur_restart"}, Submission: contract.ImageTaskSubmission{Base: "https://images.example.com", Credential: "secret", IdempotencyKey: "restart-key", Body: []byte(`{"model":"gpt-image-2"}`), TaskID: "imgtask_restart"}}
	if err = store.Save(ctx, r); err != nil {
		t.Fatal(err)
	}
	usage, err := repository.NewUsageStore(ctx, filepath.Join(root, "usage-records"), nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = usage.Save(ctx, domain.UsageRecord{ID: "ur_restart", UserID: 1, Kind: "image", Status: "running"}); err != nil {
		t.Fatal(err)
	}
	m, err := New(root, nil, nil, nil, slog.New(slog.DiscardHandler), nil, nil, nil, nil, RunLimitsDTO{})
	if err != nil {
		t.Fatal(err)
	}
	defer m.CloseImageDeliveries(context.Background())
	if !m.ResumableImageCharge(1, r.Delivery.ID) || m.ResumableImageCharge(2, r.Delivery.ID) {
		t.Fatal("restart would refund or cross owner")
	}
	got, err := m.svc.usage.Get(ctx, r.Delivery.UsageID)
	if err != nil || got.Status != "running" || got.FinishedAt != "" {
		t.Fatal("resumable usage marked interrupted", err, got.Status)
	}
}

func seedSubmission(t *testing.T, s *service, taskID string) domain.ImageSubmission {
	t.Helper()
	ctx := testWorkflowContext()
	wf, node := makeSubmissionNode(t, s)
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes[0].ImageGeneration = &ImageGenerationDTO{ID: "img_saved", Status: "running", Phase: "generating", Progress: 30}
	if err = s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	r := domain.ImageSubmission{
		Delivery:   domain.ImageDelivery{ValidationPolicy: 1, ID: "img_saved", OwnerID: 1, WorkflowID: wf, NodeID: node, Title: "人物 · 林天", Version: ImageVersionDTO{ID: "img_saved", Source: "generated", Prompt: "original prompt", Model: "route-image:gpt-image-2"}},
		Submission: contract.ImageTaskSubmission{Base: "https://images.example.com", Credential: "original-secret", IdempotencyKey: "saved-key", Body: []byte("{ \"prompt\":\"original prompt\",\"model\":\"gpt-image-2\" }"), TaskID: taskID},
		Price:      &domain.ImageSubmissionPrice{Mode: "per_request", UnitPrice: "0.25"},
	}
	if err = s.imageSubmissions.Save(ctx, r); err != nil {
		t.Fatal(err)
	}
	return r
}

func TestImageSubmissionRestartUsesKnownIDOrOriginalKeyAndBody(t *testing.T) {
	for _, taskID := range []string{"", "imgtask_saved"} {
		t.Run("task_id_"+taskID, func(t *testing.T) {
			s := submissionService(t)
			r := seedSubmission(t, s, taskID)
			var resumed atomic.Int32
			s.imageResumeTask = func(ctx context.Context, got contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
				resumed.Add(1)
				if got.TaskID != taskID || got.Credential != r.Submission.Credential || got.IdempotencyKey != r.Submission.IdempotencyKey || !bytes.Equal(got.Body, r.Submission.Body) {
					return imagegen.MediaDTO{}, fmt.Errorf("restart changed request")
				}
				got.TaskID = "imgtask_saved"
				if _, err := contract.CheckpointImageTask(ctx, got); err != nil {
					return imagegen.MediaDTO{}, err
				}
				if err := meter.Observe(ctx, meter.Usage{TaskID: got.TaskID, Status: "succeeded", Settled: true, ActualCost: "0.20"}); err != nil {
					return imagegen.MediaDTO{}, err
				}
				d := contract.ImageDeliverySource{Protocol: "image-tasks", Base: got.Base, Credential: got.Credential, TaskID: got.TaskID, URL: got.Base + "/api/v1/image-tasks/" + got.TaskID + "/files/0.png"}
				if _, err := contract.CheckpointImageDelivery(ctx, d); err != nil {
					return imagegen.MediaDTO{}, err
				}
				return imagegen.MediaDTO{Delivery: &d}, nil
			}
			s.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
				return imagegen.MediaDTO{Name: "original.png", Mime: "image/png", Data: []byte("original")}, nil
			}
			s.resumeImageSubmissions()
			s.resumeImageSubmissions() // A second scan must not duplicate the worker.
			n := waitDelivered(t, s, r.Delivery.WorkflowID, r.Delivery.NodeID)
			s.imageDeliveryWG.Wait()
			if resumed.Load() != 1 || len(n.ImageHistory) != 1 || n.ImageHistory[0].Prompt != "original prompt" || n.ImageGeneration.Usage.ActualCost != "0.25" {
				t.Fatal("restart lost original result/history/tariff")
			}
		})
	}
}

func TestImageSubmissionDeliveryCheckpointWinsAndShutdownRetainsSubmission(t *testing.T) {
	t.Run("delivery wins", func(t *testing.T) {
		s := submissionService(t)
		r := seedSubmission(t, s, "imgtask_saved")
		d := r.Delivery
		d.Source = contract.ImageDeliverySource{Protocol: "image-tasks", Base: r.Submission.Base, Credential: r.Submission.Credential, TaskID: r.Submission.TaskID, URL: r.Submission.Base + "/api/v1/image-tasks/" + r.Submission.TaskID + "/files/0.png"}
		d.Usage = &meter.Usage{TaskID: r.Submission.TaskID, Status: "succeeded", Settled: true, ActualCost: "0.25"}
		if err := s.imageDeliveries.Save(testWorkflowContext(), d); err != nil {
			t.Fatal(err)
		}
		var resumed, downloaded atomic.Int32
		s.imageResumeTask = func(context.Context, contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
			resumed.Add(1)
			return imagegen.MediaDTO{}, errors.New("must use durable delivery")
		}
		s.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
			downloaded.Add(1)
			return imagegen.MediaDTO{Name: "original.png", Mime: "image/png", Data: []byte("original")}, nil
		}
		priority := s.resumeImageDeliveries()
		s.resumeImageSubmissions(priority)
		n := waitDelivered(t, s, d.WorkflowID, d.NodeID)
		s.imageDeliveryWG.Wait()
		// Simulate a stale/orphaned submission appearing after the delivery has
		// completed and imageJobs has been released; the startup identity set
		// still takes priority, so there is no second retrieval or asset save.
		if err := s.imageSubmissions.Save(testWorkflowContext(), r); err != nil {
			t.Fatal(err)
		}
		s.resumeImageSubmissions(priority)
		s.imageDeliveryWG.Wait()
		if resumed.Load() != 0 || downloaded.Load() != 1 || n.ImageGeneration.Usage.ActualCost != "0.25" {
			t.Fatal("duplicate recovery or lost settled receipt")
		}
	})
	t.Run("shutdown handoff", func(t *testing.T) {
		s := submissionService(t)
		r := seedSubmission(t, s, "imgtask_saved")
		m := &Module{svc: s}
		if err := m.CloseImageDeliveries(context.Background()); err != nil {
			t.Fatal(err)
		}
		var resumed atomic.Int32
		s.imageResumeTask = func(context.Context, contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
			resumed.Add(1)
			return imagegen.MediaDTO{}, nil
		}
		s.launchImageSubmission(testWorkflowContext(), r, nil)
		s.imageDeliveryWG.Wait()
		items, err := s.imageSubmissions.List(context.Background())
		if err != nil || len(items) != 1 || resumed.Load() != 0 {
			t.Fatal("shutdown lost checkpoint or started a new request")
		}
	})
}
