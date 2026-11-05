package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"bytes"
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func pauseTestWait(t *testing.T, signal <-chan struct{}) {
	t.Helper()
	select {
	case <-signal:
	case <-time.After(3 * time.Second):
		t.Fatal("image worker did not reach expected phase")
	}
}

func TestImagePauseCancelsRequestPreservesLateIDAndResumesOriginal(t *testing.T) {
	s := submissionService(t)
	billing := &recordingBilling{completed: make(chan billingCompletion, 16)}
	s.billing = billing
	r := seedSubmission(t, s, "")
	ctx := testWorkflowContext()
	if err := billing.Begin(ctx, 1, r.Delivery.ID, "original"); err != nil {
		t.Fatal(err)
	}
	entered := make(chan struct{})
	var calls atomic.Int32
	s.imageResumeTask = func(ctx context.Context, got contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		if got.IdempotencyKey != r.Submission.IdempotencyKey || !bytes.Equal(got.Body, r.Submission.Body) || got.Credential != r.Submission.Credential {
			return imagegen.MediaDTO{}, fmt.Errorf("identity changed")
		}
		if calls.Add(1) == 1 {
			close(entered)
			<-ctx.Done()
			// A response accepted just before cancellation may still disclose its ID.
			got.TaskID = "imgtask_late"
			if _, err := contract.CheckpointImageTask(ctx, got); err != nil {
				return imagegen.MediaDTO{}, err
			}
			return imagegen.MediaDTO{}, ctx.Err()
		}
		if got.TaskID != "imgtask_late" {
			return imagegen.MediaDTO{}, fmt.Errorf("late ID lost; would POST twice")
		}
		if err := meter.Observe(ctx, meter.Usage{TaskID: got.TaskID, Status: "succeeded", Settled: true, ActualCost: "0.2"}); err != nil {
			return imagegen.MediaDTO{}, err
		}
		d := contract.ImageDeliverySource{Protocol: "image-tasks", Base: got.Base, Credential: got.Credential, TaskID: got.TaskID, URL: got.Base + "/api/v1/image-tasks/" + got.TaskID + "/files/0.png"}
		_, err := contract.CheckpointImageDelivery(ctx, d)
		return imagegen.MediaDTO{Delivery: &d}, err
	}
	s.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		return imagegen.MediaDTO{Name: "original.png", Mime: "image/png", Data: []byte("original")}, nil
	}
	s.resumeImageSubmissions()
	pauseTestWait(t, entered)
	n, err := s.PauseImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID)
	if err != nil || !n.ImageGeneration.Paused || !n.ImageGeneration.CanPause || n.ImageGeneration.Status != "running" {
		t.Fatal("pause not reflected", err, n.ImageGeneration)
	}
	s.imageDeliveryWG.Wait()
	if calls.Load() != 1 || !s.imageJobRunning(1, r.Delivery.WorkflowID, r.Delivery.NodeID) {
		t.Fatal("paused task retried or released identity")
	}
	got, err := s.imageSubmissions.Get(ctx, r.Delivery.ID)
	if err != nil || got.Submission.TaskID != "imgtask_late" || !bytes.Equal(got.Submission.Body, r.Submission.Body) {
		t.Fatal("checkpoint lost", err)
	}
	select {
	case <-billing.completed:
		t.Fatal("pause finalized/refunded unsettled generation")
	default:
	}
	if err := s.GenerateImage(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID); !errors.Is(err, ErrAlreadyRun) {
		t.Fatal("paused task allowed replacement", err)
	}
	if _, err = s.ResumeImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err != nil {
		t.Fatal(err)
	}
	n = waitDelivered(t, s, r.Delivery.WorkflowID, r.Delivery.NodeID)
	s.imageDeliveryWG.Wait()
	if calls.Load() != 2 || len(n.ImageHistory) != 1 || n.ImageGeneration.Paused || n.ImageGeneration.Progress != 100 {
		t.Fatal("resume lost completion")
	}
}

func TestImagePauseInitialCallCannotRestartThroughHandoff(t *testing.T) {
	s := submissionService(t)
	wf, node := makeSubmissionNode(t, s)
	source := contract.ImageTaskSubmission{Base: "https://images.example.com", Credential: "secret", IdempotencyKey: "initial-key", Body: []byte(`{"model":"gpt-image-2","prompt":"original"}`)}
	entered := make(chan struct{})
	var recoveryCalls atomic.Int32
	s.imageFactory = func(string, string) (imagegen.Generator, error) {
		return submissionTestGenerator{func(ctx context.Context) (imagegen.MediaDTO, error) {
			if _, err := contract.CheckpointImageTask(ctx, source); err != nil {
				return imagegen.MediaDTO{}, err
			}
			close(entered)
			<-ctx.Done()
			source.TaskID = "imgtask_initial_late"
			_, err := contract.CheckpointImageTask(ctx, source)
			if err != nil {
				return imagegen.MediaDTO{}, err
			}
			return imagegen.MediaDTO{}, ctx.Err()
		}}, nil
	}
	s.imageResumeTask = func(context.Context, contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		recoveryCalls.Add(1)
		return imagegen.MediaDTO{}, errors.New("should stay paused")
	}
	if err := s.GenerateImage(testWorkflowContext(), wf, node); err != nil {
		t.Fatal(err)
	}
	pauseTestWait(t, entered)
	n, err := s.ImageGeneration(testWorkflowContext(), wf, node)
	if err != nil || !n.ImageGeneration.CanPause {
		t.Fatal("durable initial request not pausable", err)
	}
	n, err = s.PauseImageGeneration(testWorkflowContext(), wf, node, n.ImageGeneration.ID)
	if err != nil || !n.ImageGeneration.Paused {
		t.Fatal(err)
	}
	s.imageDeliveryWG.Wait()
	r, err := s.imageSubmissions.Get(testWorkflowContext(), n.ImageGeneration.ID)
	if err != nil || r.Submission.TaskID != "imgtask_initial_late" || recoveryCalls.Load() != 0 {
		t.Fatal("initial handoff revived paused worker", err)
	}
}

func TestImagePausePersistsAcrossRestartWithoutRefundOrNetwork(t *testing.T) {
	s := submissionService(t)
	r := seedSubmission(t, s, "imgtask_saved")
	ctx := testWorkflowContext()
	f, err := s.loadDefinition(ctx, r.Delivery.WorkflowID)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes[0].ImageGeneration.Paused = true
	f.Workflow.Nodes[0].ImageGeneration.CanPause = true
	if err = s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	s.imageResumeTask = func(context.Context, contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		calls.Add(1)
		return imagegen.MediaDTO{}, errors.New("must not resume paused")
	}
	s.resumeImageSubmissions()
	s.imageDeliveryWG.Wait()
	n, err := s.ImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID)
	if err != nil || !n.ImageGeneration.Paused || n.ImageGeneration.Status != "running" || calls.Load() != 0 || !s.imageJobRunning(1, r.Delivery.WorkflowID, r.Delivery.NodeID) {
		t.Fatal("restart revived or failed paused task", err)
	}
	if err = s.GenerateImage(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID); !errors.Is(err, ErrAlreadyRun) {
		t.Fatal("restart released paused identity", err)
	}
}

func TestImagePauseRejectsWrongGenerationOwnerAndMissingCheckpoint(t *testing.T) {
	s := submissionService(t)
	r := seedSubmission(t, s, "")
	ctx := testWorkflowContext()
	for _, id := range []string{"", "img_wrong"} {
		if _, err := s.PauseImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, id); err == nil {
			t.Fatal("wrong ID accepted")
		}
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	if _, err := s.PauseImageGeneration(other, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err == nil {
		t.Fatal("cross-owner pause")
	}
	if err := s.imageSubmissions.Delete(ctx, r.Delivery.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.PauseImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err == nil {
		t.Fatal("missing checkpoint accepted")
	}
	f, err := s.loadDefinition(ctx, r.Delivery.WorkflowID)
	if err != nil || f.Workflow.Nodes[0].ImageGeneration.Paused || s.imagePaused(r.Delivery.ID) {
		t.Fatal("rejected pause mutated state", err)
	}
}

func TestImagePauseConcurrentResumeCreatesOneWorker(t *testing.T) {
	s := submissionService(t)
	r := seedSubmission(t, s, "")
	ctx := testWorkflowContext()
	f, _ := s.loadDefinition(ctx, r.Delivery.WorkflowID)
	f.Workflow.Nodes[0].ImageGeneration.Paused = true
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	s.resumeImageSubmissions()
	var calls atomic.Int32
	s.imageResumeTask = func(ctx context.Context, _ contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		calls.Add(1)
		<-ctx.Done()
		return imagegen.MediaDTO{}, ctx.Err()
	}
	var wg sync.WaitGroup
	errorsFound := make(chan error, 8)
	for range 8 {
		wg.Go(func() {
			_, err := s.ResumeImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID)
			errorsFound <- err
		})
	}
	wg.Wait()
	close(errorsFound)
	for err := range errorsFound {
		if err != nil {
			t.Fatal(err)
		}
	}
	for end := time.Now().Add(time.Second); calls.Load() == 0 && time.Now().Before(end); {
		time.Sleep(time.Millisecond)
	}
	if calls.Load() != 1 {
		t.Fatalf("resume launched %d workers", calls.Load())
	}
	if _, err := s.PauseImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err != nil {
		t.Fatal(err)
	}
	s.imageDeliveryWG.Wait()
}

func TestImagePauseSuccessReceiptWinsCancellation(t *testing.T) {
	s := submissionService(t)
	r := seedSubmission(t, s, "imgtask_saved")
	ctx := testWorkflowContext()
	entered := make(chan struct{})
	s.imageResumeTask = func(ctx context.Context, got contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		close(entered)
		<-ctx.Done()
		if err := meter.Observe(ctx, meter.Usage{TaskID: got.TaskID, Status: "succeeded", Settled: true, ActualCost: "0.2"}); err != nil {
			return imagegen.MediaDTO{}, err
		}
		d := contract.ImageDeliverySource{Protocol: "image-tasks", Base: got.Base, Credential: got.Credential, TaskID: got.TaskID, URL: got.Base + "/api/v1/image-tasks/" + got.TaskID + "/files/0.png"}
		_, err := contract.CheckpointImageDelivery(ctx, d)
		return imagegen.MediaDTO{Delivery: &d}, err
	}
	s.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		return imagegen.MediaDTO{Name: "original.png", Mime: "image/png", Data: []byte("original")}, nil
	}
	s.resumeImageSubmissions()
	pauseTestWait(t, entered)
	if _, err := s.PauseImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err != nil {
		t.Fatal(err)
	}
	n := waitDelivered(t, s, r.Delivery.WorkflowID, r.Delivery.NodeID)
	s.imageDeliveryWG.Wait()
	if n.ImageGeneration.Paused || n.ImageGeneration.CanPause || len(n.ImageHistory) != 1 {
		t.Fatal("pause hid successful result")
	}
}

type pauseFaultRepository struct {
	Repository
	fail func(workflowFile) bool
}

type pauseReadFaultRepository struct {
	Repository
	fail atomic.Bool
}

func (r *pauseReadFaultRepository) Load(ctx context.Context, id string) (workflowFile, error) {
	if r.fail.Load() {
		return workflowFile{}, errors.New("temporary workflow read failure")
	}
	return r.Repository.Load(ctx, id)
}

func TestImagePauseStartupReadFailurePreservesUnknownOutcome(t *testing.T) {
	s := submissionService(t)
	r := seedSubmission(t, s, "")
	repo := &pauseReadFaultRepository{Repository: s.repo}
	repo.fail.Store(true)
	s.repo = repo
	var calls atomic.Int32
	s.imageResumeTask = func(context.Context, contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		calls.Add(1)
		return imagegen.MediaDTO{}, errors.New("must hold request while pause state unreadable")
	}
	s.resumeImageSubmissions()
	s.imageDeliveryWG.Wait()
	repo.fail.Store(false)
	n, err := s.ImageGeneration(testWorkflowContext(), r.Delivery.WorkflowID, r.Delivery.NodeID)
	if err != nil || n.ImageGeneration.Status != "running" || calls.Load() != 0 || !s.imageJobRunning(1, r.Delivery.WorkflowID, r.Delivery.NodeID) {
		t.Fatal("startup read outage failed or released unknown upstream task", err)
	}
}

func (r pauseFaultRepository) Store(ctx context.Context, f workflowFile) error {
	if r.fail(f) {
		return errors.New("simulated workflow storage outage")
	}
	return r.Repository.Store(ctx, f)
}

func TestImagePauseStorageFailureDoesNotCancelWorker(t *testing.T) {
	s := submissionService(t)
	r := seedSubmission(t, s, "")
	var reject atomic.Bool
	reject.Store(true)
	s.repo = pauseFaultRepository{Repository: s.repo, fail: func(f workflowFile) bool {
		return reject.Load() && f.Workflow.Nodes[0].ImageGeneration.Paused
	}}
	entered, cancelled := make(chan struct{}), make(chan struct{})
	s.imageResumeTask = func(ctx context.Context, _ contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		close(entered)
		<-ctx.Done()
		close(cancelled)
		return imagegen.MediaDTO{}, ctx.Err()
	}
	s.resumeImageSubmissions()
	pauseTestWait(t, entered)
	ctx := testWorkflowContext()
	if _, err := s.PauseImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err == nil {
		t.Fatal("pause acknowledged without durable state")
	}
	select {
	case <-cancelled:
		t.Fatal("worker cancelled despite failed pause persistence")
	default:
	}
	f, err := s.loadDefinition(ctx, r.Delivery.WorkflowID)
	if err != nil || f.Workflow.Nodes[0].ImageGeneration.Paused || s.imagePaused(r.Delivery.ID) {
		t.Fatal("failed save left paused state", err)
	}
	reject.Store(false)
	if _, err := s.PauseImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err != nil {
		t.Fatal(err)
	}
	s.imageDeliveryWG.Wait()
}

func TestImagePauseLateSettledReceiptCanResumeWithoutDeliveryCheckpoint(t *testing.T) {
	s := submissionService(t)
	r := seedSubmission(t, s, "imgtask_saved")
	var failed atomic.Bool
	s.repo = pauseFaultRepository{Repository: s.repo, fail: func(f workflowFile) bool {
		g := f.Workflow.Nodes[0].ImageGeneration
		return g.Paused && g.Usage != nil && g.Usage.Settled && failed.CompareAndSwap(false, true)
	}}
	entered := make(chan struct{})
	var calls atomic.Int32
	s.imageResumeTask = func(ctx context.Context, got contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		if got.TaskID != r.Submission.TaskID || !bytes.Equal(got.Body, r.Submission.Body) || got.IdempotencyKey != r.Submission.IdempotencyKey {
			return imagegen.MediaDTO{}, errors.New("changed task identity")
		}
		if calls.Add(1) == 1 {
			close(entered)
			<-ctx.Done()
			return imagegen.MediaDTO{}, meter.Observe(ctx, meter.Usage{TaskID: got.TaskID, Status: "succeeded", Settled: true, ActualCost: "0.2"})
		}
		d := contract.ImageDeliverySource{Protocol: "image-tasks", Base: got.Base, Credential: got.Credential, TaskID: got.TaskID, URL: got.Base + "/api/v1/image-tasks/" + got.TaskID + "/files/0.png"}
		_, err := contract.CheckpointImageDelivery(ctx, d)
		return imagegen.MediaDTO{Delivery: &d}, err
	}
	s.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		return imagegen.MediaDTO{Name: "original.png", Mime: "image/png", Data: []byte("original")}, nil
	}
	s.resumeImageSubmissions()
	pauseTestWait(t, entered)
	ctx := testWorkflowContext()
	if _, err := s.PauseImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err != nil {
		t.Fatal(err)
	}
	s.imageDeliveryWG.Wait()
	checkpoint, err := s.imageSubmissions.Get(ctx, r.Delivery.ID)
	if err != nil || checkpoint.Delivery.Usage == nil || !checkpoint.Delivery.Usage.Settled || !failed.Load() {
		t.Fatal("did not exercise durable settled receipt before workflow save failed", err)
	}
	if _, err = s.ResumeImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err != nil {
		t.Fatal(err)
	}
	n := waitDelivered(t, s, r.Delivery.WorkflowID, r.Delivery.NodeID)
	s.imageDeliveryWG.Wait()
	if calls.Load() != 2 || n.ImageGeneration.Paused || len(n.ImageHistory) != 1 {
		t.Fatal("settled paused task was stranded")
	}
}

func TestImagePauseLateTerminalFailureRetriesCleanupAndReleasesNode(t *testing.T) {
	s := submissionService(t)
	r := seedSubmission(t, s, "imgtask_saved")
	var failed atomic.Bool
	s.repo = pauseFaultRepository{Repository: s.repo, fail: func(f workflowFile) bool {
		return f.Workflow.Nodes[0].ImageGeneration.Status == "failed" && failed.CompareAndSwap(false, true)
	}}
	entered := make(chan struct{})
	s.imageResumeTask = func(ctx context.Context, _ contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		close(entered)
		<-ctx.Done()
		return imagegen.MediaDTO{}, &contract.ImageTaskTerminalError{Err: errors.New("upstream definitively rejected")}
	}
	s.resumeImageSubmissions()
	pauseTestWait(t, entered)
	ctx := testWorkflowContext()
	n, err := s.PauseImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID)
	if err != nil {
		t.Fatal(err)
	}
	s.imageDeliveryWG.Wait()
	if !failed.Load() || n.ImageGeneration.Status != "failed" || n.ImageGeneration.Paused || n.ImageGeneration.CanPause || s.imageJobRunning(1, r.Delivery.WorkflowID, r.Delivery.NodeID) {
		t.Fatal("terminal receipt stranded paused generation", n.ImageGeneration)
	}
	if _, err := s.imageSubmissions.Get(ctx, r.Delivery.ID); err == nil {
		t.Fatal("terminal checkpoint not retired")
	}
}

func TestImagePauseMissingCanvasGenerationDoesNotRestartSubmission(t *testing.T) {
	for _, missing := range []string{"node", "generation", "workflow"} {
		t.Run(missing, func(t *testing.T) {
			s := submissionService(t)
			r := seedSubmission(t, s, "")
			ctx := testWorkflowContext()
			f, err := s.loadDefinition(ctx, r.Delivery.WorkflowID)
			if err != nil {
				t.Fatal(err)
			}
			switch missing {
			case "node":
				f.Workflow.Nodes = nil
			case "generation":
				f.Workflow.Nodes[0].ImageGeneration.ID = "img_replacement"
			case "workflow":
				s.repo = missingWorkflowRepository{Repository: s.repo}
			}
			if missing != "workflow" {
				if err := s.storeDefinition(ctx, f); err != nil {
					t.Fatal(err)
				}
			}
			var calls atomic.Int32
			s.imageResumeTask = func(context.Context, contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
				calls.Add(1)
				return imagegen.MediaDTO{}, errors.New("must not restart")
			}
			s.resumeImageSubmissions()
			s.imageDeliveryWG.Wait()
			if calls.Load() != 0 {
				t.Fatal("unverifiable canvas state launched provider request")
			}
		})
	}
}

// A missing archive can still occur outside the retired workflow-delete API.
type missingWorkflowRepository struct{ Repository }

func (missingWorkflowRepository) Load(context.Context, string) (workflowFile, error) {
	return workflowFile{}, ErrNotFound
}
