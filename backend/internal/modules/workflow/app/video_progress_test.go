package app

import (
	"context"
	"errors"
	"testing"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
)

type progressVideo struct{}

func (progressVideo) Name() string { return "progress fixture" }
func (progressVideo) GenerateVideo(ctx context.Context, _ videoRequest) (mediaOutput, int, error) {
	contract.ReportVideoStage(ctx, "submitting")
	contract.ReportVideoStatus(ctx, "queued")
	contract.ReportVideoStatus(ctx, "running")
	contract.ReportVideoStatus(ctx, "succeeded")
	return mediaOutput{Mime: "video/mp4", Data: []byte{1}}, 0, nil
}

type progressSink struct {
	entered, release chan struct{}
	err              error
}

func (s *progressSink) SaveAsset(ctx context.Context, _, name string, _ []byte) (string, string, error) {
	close(s.entered)
	select {
	case <-ctx.Done():
		return "", "", ctx.Err()
	case <-s.release:
	}
	return "video_asset", name, s.err
}

func TestVideoProgressPublishesUpdatesAndWaitsForAssetSave(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(map[bool]string{false: "success", true: "save_failure"}[fail], func(t *testing.T) {
			s := newTestService(t)
			ctx := testWorkflowContext()
			wf, err := s.Create(ctx, "video progress")
			if err != nil {
				t.Fatal(err)
			}
			f, err := s.loadDefinition(ctx, wf.Workflow.ID)
			if err != nil {
				t.Fatal(err)
			}
			f.Workflow.Nodes = []NodeDTO{{ID: "video", Role: roleVideo, Model: "fixture", Input: "test", IO: true}}
			f.Workflow.Edges = nil
			if err := s.storeDefinition(ctx, f); err != nil {
				t.Fatal(err)
			}
			sink := &progressSink{entered: make(chan struct{}), release: make(chan struct{})}
			if fail {
				sink.err = errors.New("asset save failed")
			}
			s.assetSink = sink
			s.resolveVideo = func(string) videoGenerator { return progressVideo{} }
			id, err := s.StartRun(ctx, wf.Workflow.ID, "video", "single")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = s.StopRun(ctx, wf.Workflow.ID, id) })
			pauseTestWait(t, sink.entered)
			before, err := s.RunUpdates(ctx, wf.Workflow.ID, id, 0, 0)
			if err != nil {
				t.Fatal(err)
			}
			state := before.States["video"]
			if state.Status != "running" || state.VideoProgress == nil || state.VideoProgress.Phase != "saving" || state.VideoProgress.Progress != 90 || state.OutputAssetID != "" {
				t.Fatalf("premature completion: %+v", state)
			}
			close(sink.release)
			for deadline := time.Now().Add(3 * time.Second); ; {
				after, err := s.RunUpdates(ctx, wf.Workflow.ID, id, before.Version, before.LogOffset)
				if err != nil {
					t.Fatal(err)
				}
				if after.Status != "running" {
					final := after.States["video"]
					if fail {
						if final.Status != "failed" || final.VideoProgress.Progress >= 100 {
							t.Fatalf("save failure marked completed: %+v", final)
						}
					} else if final.Status != "done" || final.VideoProgress.Progress != 100 || final.OutputAssetID != "video_asset" {
						t.Fatalf("missing completion update: %+v", final)
					}
					break
				}
				if time.Now().After(deadline) {
					t.Fatal("run did not finish")
				}
				time.Sleep(time.Millisecond)
			}
			if state.VideoProgress.Progress != 90 {
				t.Fatal("published snapshot was mutated")
			}
		})
	}
}

func TestVideoProgressIgnoresDuplicateRegressiveAndLateEvents(t *testing.T) {
	r := &liveRun{status: "running", states: map[string]*NodeRunDTO{"v": {Status: "running"}}}
	ctx, cancel := context.WithCancel(context.Background())
	ctx = videoProgressContext(ctx, r, "v")
	contract.ReportVideoStatus(ctx, "running")
	old, version := r.states["v"].VideoProgress, r.version
	contract.ReportVideoStatus(ctx, "queued")
	contract.ReportVideoStatus(ctx, "running")
	contract.ReportVideoStatus(ctx, "unknown-secret-value")
	if r.version != version {
		t.Fatal("duplicate/unknown/regressive event changed polling state")
	}
	contract.ReportVideoStatus(ctx, "succeeded")
	if old.Progress != 35 || r.states["v"].VideoProgress.Progress != 80 {
		t.Fatal("snapshot not immutable")
	}
	cancel()
	contract.ReportVideoStage(ctx, "saving")
	if r.states["v"].VideoProgress.Progress != 80 {
		t.Fatal("cancelled callback updated progress")
	}
	ctx = videoProgressContext(context.Background(), r, "v")
	r.states["v"].Status = "failed"
	contract.ReportVideoStage(ctx, "saving")
	if r.states["v"].VideoProgress.Progress != 80 {
		t.Fatal("late callback updated terminal node")
	}
}
