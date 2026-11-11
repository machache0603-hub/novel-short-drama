package app

import (
	"context"
	"testing"
)

func deleteStopFixture(t *testing.T) (*service, context.Context, string) {
	t.Helper()
	s, ctx, _, device := browserFixture(t)
	s.imageDeliveryClosing = true
	t.Cleanup(func() { s.imageDeliveryCancel() })
	detail, err := s.Create(ctx, "删除即停止")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{
		{ID: "v1", Title: "1", Role: "video", Model: "browser:" + device + ":seedance-2.0-fast", Input: "镜头一", Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}},
		{ID: "v2", Title: "2", Role: "video", Model: "browser:" + device + ":seedance-2.0-fast", Input: "镜头二", Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}},
	}
	if err = s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "删除即停止", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	return s, ctx, detail.Workflow.ID
}

func browserJobPhase(t *testing.T, s *service, ctx context.Context, id string) (string, bool) {
	t.Helper()
	u, _ := workflowUser(ctx)
	state, err := s.browserVideos.Load(ctx, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, j := range state.Jobs {
		if j.ID == id {
			return j.Phase, browserTerminal(j)
		}
	}
	t.Fatalf("job %s missing", id)
	return "", false
}

func TestDeletingRunningBrowserTaskStopsIt(t *testing.T) {
	s, ctx, wf := deleteStopFixture(t)
	run, err := s.StartRun(ctx, wf, "v1", "single")
	if err != nil {
		t.Fatal(err)
	}
	// 过期页面不带删除清单时不停止。
	saveWithout(t, s, ctx, wf, false, "v1")
	if phase, ended := browserJobPhase(t, s, ctx, run); ended {
		t.Fatalf("stale save stopped the task: %s", phase)
	}
	f, _ := s.loadDefinition(ctx, wf)
	f.Workflow.Nodes = append(f.Workflow.Nodes, NodeDTO{ID: "v1", Title: "1", Role: "video", Model: f.Workflow.Nodes[0].Model, Input: "镜头一", Video: f.Workflow.Nodes[0].Video})
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	saveWithout(t, s, ctx, wf, true, "v1")
	if phase, ended := browserJobPhase(t, s, ctx, run); !ended {
		t.Fatalf("deleted running task still pending: %s", phase)
	}
}

func TestDeletingNodeCancelsItsLiveRun(t *testing.T) {
	s, ctx, wf := deleteStopFixture(t)
	u, _ := workflowUser(ctx)
	runCtx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	other, otherCancel := context.WithCancel(context.Background())
	t.Cleanup(otherCancel)
	s.mu.Lock()
	s.runs["rn_deleted"] = &liveRun{id: "rn_deleted", wfID: wf, ownerID: u.ID, status: "running", states: map[string]*NodeRunDTO{"v1": {Status: "running"}}, cancel: cancel}
	s.runs["rn_other"] = &liveRun{id: "rn_other", wfID: wf, ownerID: u.ID, status: "running", states: map[string]*NodeRunDTO{"v2": {Status: "running"}}, cancel: otherCancel}
	s.mu.Unlock()
	saveWithout(t, s, ctx, wf, true, "v1")
	if runCtx.Err() == nil {
		t.Fatal("run of the deleted node was not stopped")
	}
	if other.Err() != nil {
		t.Fatal("run of another node was stopped")
	}
}

func TestDeletedImageNodeJobDoesNotBlockOtherRuns(t *testing.T) {
	s, ctx, wf := deleteStopFixture(t)
	u, _ := workflowUser(ctx)
	f, _ := s.loadDefinition(ctx, wf)
	s.imageJobs.Store(imageJobKey{userID: u.ID, workflowID: wf, nodeID: "deleted-image"}, "img_orphan")
	if s.imageJobsConflictWithRun(u.ID, wf, f.Workflow.Nodes, nil) {
		t.Fatal("image job of a deleted node blocks other runs")
	}
	s.imageJobs.Store(imageJobKey{userID: u.ID, workflowID: wf, nodeID: "v2"}, "img_live")
	if !s.imageJobsConflictWithRun(u.ID, wf, f.Workflow.Nodes, nil) {
		t.Fatal("image job of an existing node must still conflict")
	}
}
