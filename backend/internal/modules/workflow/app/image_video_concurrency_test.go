package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"bytes"
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	imagegen "backend/internal/modules/workflow/internal/task/image"
)

type concurrentImageGenerator struct{ entered, finish chan struct{} }

func (g concurrentImageGenerator) Generate(ctx context.Context, _ imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	close(g.entered)
	select {
	case <-g.finish:
	case <-ctx.Done():
		return imagegen.MediaDTO{}, ctx.Err()
	}
	return imagegen.MediaDTO{Name: "result.png", Mime: "image/png", Data: []byte("image result")}, nil
}
func configureConcurrentImage(t *testing.T, s *service) concurrentImageGenerator {
	t.Helper()
	s.routes = &routeRegistry{Groups: []modelRoute{{Name: "image", Kind: "image", Model: "gpt-image-2", Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
	s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "test", Enabled: true, Models: []string{"gpt-image-2"}}}}
	s.assets, s.assetSink = &imageTestAssets{}, &versionAssetSink{}
	g := concurrentImageGenerator{make(chan struct{}), make(chan struct{})}
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return g, nil }
	return g
}
func concurrentImageNode() NodeDTO {
	n := imageFixture()
	n.Model = "managed-image:p:gpt-image-2"
	prompt := "independent image\nlatest draft"
	n.Image = &ImageConfigDTO{Prompt: &prompt}
	return n
}
func waitConcurrentImage(t *testing.T, s *service, wf, node string) NodeDTO {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		n, err := s.ImageGeneration(testWorkflowContext(), wf, node)
		if err != nil {
			t.Fatal(err)
		}
		if n.ImageGeneration != nil && n.ImageGeneration.Status == "succeeded" {
			return n
		}
		if time.Now().After(deadline) {
			t.Fatalf("image did not finish: %+v", n.ImageGeneration)
		}
		time.Sleep(time.Millisecond)
	}
}
func TestIndependentImageDuringPlatformAndBrowserVideo(t *testing.T) {
	for _, kind := range []string{"platform", "browser"} {
		t.Run(kind, func(t *testing.T) {
			s, ctx, _, device := browserFixture(t)
			image := configureConcurrentImage(t, s)
			n := concurrentImageNode()
			v := NodeDTO{ID: "video", Title: "video", Role: roleVideo, IO: true, Model: "test-video", Input: "original video prompt"}
			if kind == "browser" {
				data := videoReferenceImageFixture(t, "png")
				s.assets = &externalTestAssets{files: map[string]AssetFile{"a": {Name: "a.png", Mime: "image/png", Data: data}, "b": {Name: "b.png", Mime: "image/png", Data: data}}}
				v.Model = "browser:" + device + ":seedance-2.0-fast"
				v.Video = &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}
			}
			gate := heldConflictVideo{entered: make(chan struct{})}
			s.resolveVideo = func(string) videoGenerator { return gate }
			wf, err := s.Create(ctx, "concurrent")
			if err != nil {
				t.Fatal(err)
			}
			// Video consumes the existing image snapshot while that image can be regenerated.
			req := SaveReq{Name: "concurrent", Nodes: []NodeDTO{n, v}, Edges: []EdgeDTO{{From: n.ID, To: v.ID}}}
			if err = s.Save(ctx, wf.Workflow.ID, req); err != nil {
				t.Fatal(err)
			}
			rid, err := s.StartRun(ctx, wf.Workflow.ID, v.ID, "single")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = s.StopRun(ctx, wf.Workflow.ID, rid) })
			if kind == "platform" {
				pauseTestWait(t, gate.entered)
			}
			before, _ := s.browserVideos.Load(ctx, 1)
			if err = s.GenerateImage(ctx, wf.Workflow.ID, n.ID); err != nil {
				t.Fatal("independent image blocked by video", err)
			}
			pauseTestWait(t, image.entered)
			if err = s.GenerateImage(ctx, wf.Workflow.ID, n.ID); !errors.Is(err, ErrAlreadyRun) {
				t.Fatal("duplicate image accepted", err)
			}
			close(image.finish)
			result := waitConcurrentImage(t, s, wf.Workflow.ID, n.ID)
			run, err := s.RunStatus(ctx, wf.Workflow.ID, rid)
			if err != nil || run.Status != "running" {
				t.Fatal("image changed video run", run.Status, err)
			}
			after, _ := s.browserVideos.Load(ctx, 1)
			if !reflect.DeepEqual(before.Jobs, after.Jobs) {
				t.Fatal("image modified browser video snapshot")
			}
			if err = s.Save(ctx, wf.Workflow.ID, req); err != nil {
				t.Fatal(err)
			}
			if err = s.StopRun(ctx, wf.Workflow.ID, rid); err != nil {
				t.Fatal(err)
			}
			waitRunEnd(t, s, wf.Workflow.ID, rid)
			saved, err := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
			if err != nil || !reflect.DeepEqual(result.ImageHistory, saved.ImageHistory) || result.ImageCurrentID != saved.ImageCurrentID {
				t.Fatal("video finish/stale autosave lost image result", err)
			}
		})
	}
}
func TestConcurrentImageWaitsForUserCapacity(t *testing.T) {
	s := newTestService(t)
	ctx := testWorkflowContext()
	image := configureConcurrentImage(t, s)
	if err := s.slots.SetLimits(RunLimitsDTO{PerUser: 1, PerProvider: 4}); err != nil {
		t.Fatal(err)
	}
	video := heldConflictVideo{entered: make(chan struct{})}
	s.resolveVideo = func(string) videoGenerator { return video }
	wf, _ := s.Create(ctx, "capacity")
	n := concurrentImageNode()
	if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "capacity", Nodes: []NodeDTO{n, {ID: "video", Role: roleVideo, Model: "test-video", Input: "video"}}}); err != nil {
		t.Fatal(err)
	}
	rid, err := s.StartRun(ctx, wf.Workflow.ID, "video", "single")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.StopRun(ctx, wf.Workflow.ID, rid) })
	pauseTestWait(t, video.entered)
	if err = s.GenerateImage(ctx, wf.Workflow.ID, n.ID); err != nil {
		t.Fatal("queued image rejected", err)
	}
	for deadline := time.Now().Add(3 * time.Second); ; {
		state, _ := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
		if state.ImageGeneration != nil && state.ImageGeneration.Queue != nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("image did not enter capacity queue")
		}
		time.Sleep(time.Millisecond)
	}
	select {
	case <-image.entered:
		t.Fatal("user capacity was bypassed")
	default:
	}
	if err = s.StopRun(ctx, wf.Workflow.ID, rid); err != nil {
		t.Fatal(err)
	}
	pauseTestWait(t, image.entered)
	close(image.finish)
	waitConcurrentImage(t, s, wf.Workflow.ID, n.ID)
}
func TestImageQueuedInWorkflowCannotBeSentAgain(t *testing.T) {
	for _, status := range []string{"queued", "running"} {
		t.Run(status, func(t *testing.T) {
			s := newTestService(t)
			ctx := testWorkflowContext()
			configureConcurrentImage(t, s)
			wf, _ := s.Create(ctx, "reserved")
			n := concurrentImageNode()
			if err := s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "reserved", Nodes: []NodeDTO{n}}); err != nil {
				t.Fatal(err)
			}
			s.runs["run"] = &liveRun{id: "run", ownerID: 1, wfID: wf.Workflow.ID, status: "running", states: map[string]*NodeRunDTO{n.ID: {Status: status}}}
			if err := s.GenerateImage(ctx, wf.Workflow.ID, n.ID); !errors.Is(err, ErrAlreadyRun) {
				t.Fatal("in-scope image accepted", err)
			}
			saved, _ := s.ImageGeneration(ctx, wf.Workflow.ID, n.ID)
			if saved.ImageGeneration != nil {
				t.Fatal("rejection changed image")
			}
		})
	}
}

func TestPausedImageResumesOriginalRequestDuringIndependentVideo(t *testing.T) {
	s := submissionService(t)
	ctx := testWorkflowContext()
	r := seedSubmission(t, s, "imgtask_original")
	f, err := s.loadDefinition(ctx, r.Delivery.WorkflowID)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes[0].ImageGeneration.Paused = true
	if err = s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	received := make(chan contract.ImageTaskSubmission, 1)
	release := make(chan struct{})
	s.imageResumeTask = func(ctx context.Context, got contract.ImageTaskSubmission) (imagegen.MediaDTO, error) {
		received <- got
		select {
		case <-release:
		case <-ctx.Done():
			return imagegen.MediaDTO{}, ctx.Err()
		}
		delivery := contract.ImageDeliverySource{Protocol: "image-tasks", Base: got.Base, Credential: got.Credential, TaskID: got.TaskID, URL: got.Base + "/api/v1/image-tasks/" + got.TaskID + "/files/0.png"}
		_, err := contract.CheckpointImageDelivery(ctx, delivery)
		return imagegen.MediaDTO{Delivery: &delivery}, err
	}
	s.imageDownload = func(context.Context, domain.ImageDeliverySource) (imagegen.MediaDTO, error) {
		return imagegen.MediaDTO{Mime: "image/png", Name: "original.png", Data: []byte("original")}, nil
	}
	s.resumeImageSubmissions()
	s.runs["video-run"] = &liveRun{id: "video-run", ownerID: 1, wfID: r.Delivery.WorkflowID, status: "running", states: map[string]*NodeRunDTO{"video": {Status: "running"}, r.Delivery.NodeID: {Status: "idle"}}}
	if _, err = s.ResumeImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err != nil {
		t.Fatal("independent video blocked image resume", err)
	}
	select {
	case got := <-received:
		if got.TaskID != r.Submission.TaskID || got.IdempotencyKey != r.Submission.IdempotencyKey || !bytes.Equal(got.Body, r.Submission.Body) {
			t.Fatal("resuming changed original request")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("original image did not resume")
	}
	if _, err = s.ResumeImageGeneration(ctx, r.Delivery.WorkflowID, r.Delivery.NodeID, r.Delivery.ID); err != nil {
		t.Fatal(err)
	}
	select {
	case <-received:
		t.Fatal("duplicate resume submitted another request")
	default:
	}
	close(release)
	waitConcurrentImage(t, s, r.Delivery.WorkflowID, r.Delivery.NodeID)
	s.imageDeliveryWG.Wait()
}
