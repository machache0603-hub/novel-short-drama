package app

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
)

type heldConflictVideo struct{ entered chan struct{} }

func (g heldConflictVideo) Name() string { return "isolated video fixture" }
func (g heldConflictVideo) GenerateVideo(ctx context.Context, _ videoRequest) (mediaOutput, int, error) {
	close(g.entered)
	<-ctx.Done()
	return mediaOutput{}, 0, ctx.Err()
}

func TestPausedImageAllowsIndependentVideoWithoutChangingCheckpoint(t *testing.T) {
	s := submissionService(t)
	ctx := testWorkflowContext()
	r := seedSubmission(t, s, "imgtask_original")
	f, err := s.loadDefinition(ctx, r.Delivery.WorkflowID)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes[0].ImageGeneration.Paused = true
	f.Workflow.Nodes = append(f.Workflow.Nodes, NodeDTO{ID: "video", Role: roleVideo, Model: "isolated-video", Input: "丛林石台", IO: true})
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	var imageCalls atomic.Int32
	s.imageResumeTask = func(context.Context, contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		imageCalls.Add(1)
		return imagegen.MediaDTO{}, errors.New("must remain paused")
	}
	s.resumeImageSubmissions()
	before, err := s.imageSubmissions.Get(ctx, r.Delivery.ID)
	if err != nil {
		t.Fatal(err)
	}
	video := heldConflictVideo{entered: make(chan struct{})}
	s.resolveVideo = func(string) videoGenerator { return video }
	s.assetSink = &versionAssetSink{}
	runID, err := s.StartRun(ctx, r.Delivery.WorkflowID, "video", "single")
	if err != nil {
		t.Fatal("paused unrelated image blocked video", err)
	}
	t.Cleanup(func() { _ = s.StopRun(ctx, r.Delivery.WorkflowID, runID) })
	pauseTestWait(t, video.entered)
	if _, err := s.StartRun(ctx, r.Delivery.WorkflowID, "video", "single"); !errors.Is(err, ErrAlreadyRun) {
		t.Fatal("duplicate active video accepted", err)
	}
	if _, err := s.ResumeImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err == nil || !strings.Contains(err.Error(), "运行结束") {
		t.Fatal("image resumed during video run", err)
	}
	if err := s.GenerateImage(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID); !errors.Is(err, ErrAlreadyRun) {
		t.Fatal("duplicate paused image accepted", err)
	}
	if err := s.StopRun(ctx, r.Delivery.WorkflowID, runID); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(3 * time.Second); ; {
		run, err := s.RunStatus(ctx, r.Delivery.WorkflowID, runID)
		if err != nil {
			t.Fatal(err)
		}
		if run.Status != "running" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("video did not stop")
		}
		time.Sleep(time.Millisecond)
	}
	after, err := s.imageSubmissions.Get(ctx, r.Delivery.ID)
	if err != nil || !reflect.DeepEqual(before, after) || imageCalls.Load() != 0 {
		t.Fatal("video changed original image request", err, imageCalls.Load())
	}
	n, err := s.ImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID)
	if err != nil || !n.ImageGeneration.Paused || n.ImageGeneration.ID != r.Delivery.ID || !s.imageJobRunning(1, r.Delivery.WorkflowID, r.Delivery.NodeID) {
		t.Fatal("paused image reservation lost", err)
	}
	// The original image is still excluded from re-execution, even after video finishes.
	if _, err := s.StartRun(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, "single"); !errors.Is(err, ErrAlreadyRun) {
		t.Fatal("paused image executed through run API", err)
	}
}

func TestImageRunConflictRequiresPausedDrainedExcludedGeneration(t *testing.T) {
	for _, name := range []string{"paused", "active", "draining", "unknown-control", "control-active", "wrong-generation", "delivery", "in-scope", "metadata-only", "other-owner", "other-workflow"} {
		t.Run(name, func(t *testing.T) {
			s := newTestService(t)
			n := NodeDTO{ID: "image", Role: roleImage, ImageGeneration: &ImageGenerationDTO{ID: "gen", Status: "running", Phase: "submitting", Paused: true}}
			retained := map[string]NodeRunDTO{"image": {Status: "idle"}}
			key := imageJobKey{userID: 1, workflowID: "wf", nodeID: "image"}
			control := s.imageControl("gen")
			control.pause()
			if name == "other-owner" {
				key.userID = 2
			}
			if name == "other-workflow" {
				key.workflowID = "other"
			}
			s.imageJobs.Store(key, "gen")
			switch name {
			case "active":
				n.ImageGeneration.Paused = false
			case "draining":
				control.workers[&imageWorker{}] = struct{}{}
			case "unknown-control":
				s.imageControls.Delete("gen")
			case "control-active":
				control.paused = false
			case "wrong-generation":
				n.ImageGeneration.ID = "different"
			case "delivery":
				n.ImageGeneration.Phase = "downloading"
			case "in-scope":
				delete(retained, "image")
			case "metadata-only":
				delete(retained, "image")
				s.imageJobs.Delete(key)
			}
			want := name != "paused" && name != "other-owner" && name != "other-workflow"
			if got := s.imageJobsConflictWithRun(1, "wf", []NodeDTO{n}, retained); got != want {
				t.Fatal(name, got, want)
			}
		})
	}
}

func TestPausedImageStillRequiresReusableReferenceAndBlocksDownstreamExecution(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	wf, err := s.Create(ctx, "scope")
	if err != nil {
		t.Fatal(err)
	}
	f, err := s.loadDefinition(ctx, wf.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes = []NodeDTO{{ID: "image", Role: roleImage, ImageGeneration: &ImageGenerationDTO{ID: "gen", Status: "running", Phase: "submitting", Paused: true}}, {ID: "video", Role: roleVideo, Model: "test", Input: "test"}}
	f.Workflow.Edges = []EdgeDTO{{From: "image", To: "video"}}
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	s.imageJobs.Store(imageJobKey{userID: 1, workflowID: wf.Workflow.ID, nodeID: "image"}, "gen")
	s.imageControl("gen").pause()
	if _, err := s.StartRun(ctx, wf.Workflow.ID, "video", "single"); !errors.Is(err, ErrNoReusableRun) {
		t.Fatal("missing source image was bypassed", err)
	}
	if _, err := s.StartRun(ctx, wf.Workflow.ID, "image", "downstream"); !errors.Is(err, ErrAlreadyRun) {
		t.Fatal("paused node included in downstream run", err)
	}
}
