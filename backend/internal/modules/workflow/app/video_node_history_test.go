package app

import (
	"context"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

type sameNodeVideoGenerator struct{ calls chan videoRequest }

func (g sameNodeVideoGenerator) Name() string { return "视频历史测试" }
func (g sameNodeVideoGenerator) GenerateVideo(_ context.Context, req videoRequest) (mediaOutput, int, error) {
	g.calls <- req
	if strings.HasPrefix(req.Prompt, "失败") {
		return mediaOutput{}, 0, fmt.Errorf("上游生成失败")
	}
	return mediaOutput{Name: "result.mp4", Mime: "video/mp4", Data: []byte("fixture-mp4")}, 0, nil
}

// Same-node generations must survive the recent-run limit and a service restart.
// These requests explicitly rerun a node; no provider retry policy is involved.
func TestVideoSameNodeResultsSurviveRerunsFailureRestartAndPruning(t *testing.T) {
	ctx, svc := testWorkflowContext(), newTestService(t)
	gen := sameNodeVideoGenerator{calls: make(chan videoRequest, maxRunHistory+5)}
	sink := &versionAssetSink{}
	svc.resolveVideo = func(string) videoGenerator { return gen }
	svc.assetSink = sink
	detail, err := svc.Create(ctx, "同一视频块的多个结果")
	if err != nil {
		t.Fatal(err)
	}
	id := detail.Workflow.ID
	video := NodeDTO{ID: "video", Title: "视频生成", Role: roleVideo, Model: "fixture-video-model", Video: &VideoParamsDTO{Mode: "text", AspectRatio: "9:16", Resolution: "720p"}}
	nodes := []NodeDTO{video, {ID: "downstream", Role: "output", IO: true}}
	edges := []EdgeDTO{{From: "video", To: "downstream"}}
	var original NodeRunDTO
	var firstRunID string
	for generation := 1; generation <= maxRunHistory+3; generation++ {
		// Saving a draft without ResultHistory must not erase server-owned outputs.
		nodes[0].Input = fmt.Sprintf("第 %d 次生成的提示词", generation)
		nodes[0].Video = &VideoParamsDTO{Mode: "text", DurationSec: generation, AspectRatio: "9:16", Resolution: "720p"}
		if err := svc.Save(ctx, id, SaveReq{Name: detail.Workflow.Name, Nodes: nodes, Edges: edges}); err != nil {
			t.Fatal(err)
		}
		runID, err := svc.StartRun(ctx, id, "video", runModeSingle)
		if err != nil {
			t.Fatal(err)
		}
		run := waitRunEnd(t, svc, id, runID)
		state := run.States["video"]
		if state.Status != "done" || state.OutputAssetID != fmt.Sprintf("as_version_%d", generation) || state.OutputMime != "video/mp4" {
			t.Fatal("generation failed", generation, state)
		}
		if state.VideoSnapshot == nil || state.VideoSnapshot.Prompt != nodes[0].Input || state.VideoSnapshot.Model != video.Model || state.VideoSnapshot.Params.DurationSec != generation {
			t.Fatal("video snapshot changed", state)
		}
		if generation == 1 {
			original = state
			firstRunID = runID
		}
		saved, err := svc.Get(ctx, id)
		if err != nil || len(saved.Workflow.Nodes) != 2 || !reflect.DeepEqual(saved.Workflow.Edges, edges) {
			t.Fatal("rerun created nodes or changed edges", err, saved.Workflow)
		}
		if len(saved.Workflow.Nodes[0].ResultHistory) != generation {
			t.Fatal("history missing or duplicated", generation, len(saved.Workflow.Nodes[0].ResultHistory))
		}
		if saved.Workflow.Nodes[0].ResultCurrentID != "" {
			t.Fatal("successful rerun did not retain automatic latest-result selection")
		}
	}
	if sink.count.Load() != maxRunHistory+3 || len(gen.calls) != maxRunHistory+3 {
		t.Fatal("rerun duplicated a provider request", sink.count.Load(), len(gen.calls))
	}
	if _, err := svc.archivedRun(ctx, id, firstRunID); err == nil {
		t.Fatal("fixture did not prune first run")
	}

	// A failed generation records its failure but never replaces an old result.
	nodes[0].Input = "失败：这个请求应记录错误"
	if err := svc.Save(ctx, id, SaveReq{Name: detail.Workflow.Name, Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	runID, err := svc.StartRun(ctx, id, "video", runModeSingle)
	if err != nil {
		t.Fatal(err)
	}
	failed := waitRunEnd(t, svc, id, runID)
	if failed.States["video"].Status != "failed" || !strings.Contains(failed.States["video"].Error, "上游生成失败") {
		t.Fatal(failed)
	}

	freshRepo, err := newFSRepository(svc.repo.(*fsRepository).Root())
	if err != nil {
		t.Fatal(err)
	}
	restarted := newTestService(t)
	restarted.repo = freshRepo
	loaded, err := restarted.Get(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	history := loaded.Workflow.Nodes[0].ResultHistory
	if len(history) != maxRunHistory+3 || !reflect.DeepEqual(history[0].State, original) || loaded.LastRun.States["video"].Status != "failed" {
		t.Fatal("restart lost history or failure", loaded)
	}
	preview, err := restarted.GetPreview(ctx, id)
	if err != nil || !preview.Workflow.Nodes[0].ResultHistory[0].State.SnapshotTruncated {
		t.Fatal("preview fixture unexpected", err)
	}
	outputs, err := restarted.RunOutputs(ctx, id, firstRunID, []string{"video"})
	if err != nil || !reflect.DeepEqual(outputs["video"], original) {
		t.Fatal("pruned run output or generation parameters unavailable", outputs, err)
	}
	// Failure keeps an explicit error until the user adopts an older result.
	if _, err := restarted.StartRun(ctx, id, "downstream", runModeSingle); err == nil {
		t.Fatal("failed video silently substituted an old result")
	}
	loaded.Workflow.Nodes[0].ResultCurrentID = history[0].ID
	if err := restarted.Save(ctx, id, SaveReq{Name: loaded.Workflow.Name, Nodes: loaded.Workflow.Nodes, Edges: loaded.Workflow.Edges}); err != nil {
		t.Fatal(err)
	}
	runID, err = restarted.StartRun(ctx, id, "downstream", runModeSingle)
	if err != nil {
		t.Fatal(err)
	}
	reused := waitRunEnd(t, restarted, id, runID)
	if reused.Status != "done" || !reflect.DeepEqual(reused.States["video"], original) || reused.States["downstream"].Output != original.Output {
		t.Fatal("downstream did not reuse selected video", reused)
	}
	final, err := restarted.Get(ctx, id)
	if err != nil || len(final.Workflow.Nodes) != 2 || len(final.Workflow.Nodes[0].ResultHistory) != maxRunHistory+3 || final.Workflow.Nodes[0].ResultCurrentID != history[0].ID {
		t.Fatal("select/reuse changed source history", final, err)
	}
}

func TestVideoSameNodeExplicitSelectionSurvivesFailureAndNextSuccessBecomesLatest(t *testing.T) {
	ctx, svc := testWorkflowContext(), newTestService(t)
	gen := sameNodeVideoGenerator{calls: make(chan videoRequest, 3)}
	svc.resolveVideo = func(string) videoGenerator { return gen }
	svc.assetSink = &versionAssetSink{}
	detail, err := svc.Create(ctx, "视频当前结果")
	if err != nil {
		t.Fatal(err)
	}
	video := NodeDTO{ID: "video", Role: roleVideo, Model: "fixture-video-model", Input: "第一个成功结果", Video: &VideoParamsDTO{DurationSec: 5}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: detail.Workflow.Name, Nodes: []NodeDTO{video}}); err != nil {
		t.Fatal(err)
	}
	first := runToEnd(t, svc, detail.Workflow.ID)
	saved, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	selectedID := saved.Workflow.Nodes[0].ResultHistory[0].ID
	saved.Workflow.Nodes[0].ResultCurrentID = selectedID
	saved.Workflow.Nodes[0].Input = "失败：保留显式采用的结果"
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: saved.Workflow.Name, Nodes: saved.Workflow.Nodes}); err != nil {
		t.Fatal(err)
	}
	runID, err := svc.StartRun(ctx, detail.Workflow.ID, "video", runModeSingle)
	if err != nil {
		t.Fatal(err)
	}
	if run := waitRunEnd(t, svc, detail.Workflow.ID, runID); run.States["video"].Status != "failed" {
		t.Fatal(run)
	}
	saved, err = svc.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Workflow.Nodes[0].ResultCurrentID != selectedID || len(saved.Workflow.Nodes[0].ResultHistory) != 1 || !reflect.DeepEqual(saved.Workflow.Nodes[0].ResultHistory[0].State, first.States["video"]) {
		t.Fatal("failed regeneration changed adopted video", saved)
	}
	saved.Workflow.Nodes[0].Input = "新的成功结果"
	saved.Workflow.Nodes[0].Video = &VideoParamsDTO{DurationSec: 10, AspectRatio: "16:9", Resolution: "720p"}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: saved.Workflow.Name, Nodes: saved.Workflow.Nodes}); err != nil {
		t.Fatal(err)
	}
	runID, err = svc.StartRun(ctx, detail.Workflow.ID, "video", runModeSingle)
	if err != nil {
		t.Fatal(err)
	}
	if run := waitRunEnd(t, svc, detail.Workflow.ID, runID); run.States["video"].Status != "done" {
		t.Fatal(run)
	}
	saved, err = svc.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	if saved.Workflow.Nodes[0].ResultCurrentID != "" || len(saved.Workflow.Nodes[0].ResultHistory) != 2 || saved.Workflow.Nodes[0].ResultHistory[1].State.VideoSnapshot.Params.DurationSec != 10 || !reflect.DeepEqual(saved.Workflow.Nodes[0].ResultHistory[0].State, first.States["video"]) {
		t.Fatal("new success did not preserve history and select latest", saved)
	}
	if len(gen.calls) != 3 {
		t.Fatal("unexpected extra upstream submissions", len(gen.calls))
	}
}
