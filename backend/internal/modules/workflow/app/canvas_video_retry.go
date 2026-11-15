package app

import (
	"context"
	"fmt"
	"reflect"
	"slices"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

const canvasRetryRetention = 30 * time.Minute
const canvasRetryRetainedProfiles = 6

func canvasReviewFailed(j domain.CanvasVideoJob) bool {
	d := j.Diagnostic
	return j.Phase == "failed" && j.Reason == "generation_failed" && j.Submission == "accepted" && canvasHasReceipt(j.Checkpoint) &&
		d != nil && d.Stage == "generation_poll" && d.AssetStatus != nil && *d.AssetStatus == 3 && d.TaskCode != nil && *d.TaskCode == 2
}

func canvasRetryChild(state domain.CanvasVideoState, source domain.CanvasVideoJob) string {
	for _, job := range state.Jobs {
		if r := job.RetrySource; r != nil && r.JobID == source.ID && r.Attempt == source.Attempt && job.DeviceID == source.DeviceID && job.WorkflowID == source.WorkflowID && job.NodeID == source.NodeID {
			return job.ID
		}
	}
	return ""
}

func canvasRetryWorkflowReason(f workflowFile, source domain.CanvasVideoJob) string {
	if f.Workflow.PreviewKind != "" {
		return "预览画布不能提交视频任务"
	}
	i := slices.IndexFunc(f.Workflow.Nodes, func(n NodeDTO) bool { return n.ID == source.NodeID && n.Role == roleVideo && !n.MediaDisplayOnly })
	if i < 0 {
		return "原任务块已变化或已删除，请核对当前画布"
	}
	device, ok := canvasModel(f.Workflow.Nodes[i].Model)
	if !ok || device != source.DeviceID {
		return "原节点重试需要原模型连接，请检查当前模型"
	}
	if batchNodeAwaitingReview(f, source.NodeID) || batchExecuting(f.VideoBatch) && videoBatchOwnsNode(f, source.NodeID) {
		return "当前批次仍在处理此任务，请先核对原批次状态"
	}
	return ""
}

func canvasRetryStatus(state domain.CanvasVideoState, source domain.CanvasVideoJob, now time.Time) domain.CanvasVideoRetryStatus {
	deny := func(reason string) domain.CanvasVideoRetryStatus {
		return domain.CanvasVideoRetryStatus{Reason: reason}
	}
	if !source.Published || !canvasReviewFailed(source) || !validCanvasCheckpoint(source, source.Checkpoint) {
		return deny("原任务缺少已确认的审核失败及完整素材记录，不能原节点重试")
	}
	if child := canvasRetryChild(state, source); child != "" {
		return domain.CanvasVideoRetryStatus{Available: true, RunID: child}
	}
	index := canvasSessionIndex(state, source.DeviceID, source.SessionID)
	if index < 0 || state.Sessions[index].Closed || state.Sessions[index].Cleaning {
		return deny("原会话已清理或不可用，请选择重新生成")
	}
	p := state.Sessions[index]
	if p.Retired || p.Attempts >= 2 {
		return deny("原会话的两次提交许可已用完，请选择重新生成")
	}
	if p.RetryHoldUntil.IsZero() || !p.RetryHoldUntil.After(now) {
		return deny("原会话未保留或已超过 30 分钟保留期，请选择重新生成")
	}
	if !slices.ContainsFunc(state.Devices, func(d domain.CanvasVideoDevice) bool {
		return d.ID == source.DeviceID && canvasConnectionState(d) == "active" && d.RetryVersion == 1 && now.Sub(d.LastSeen) < time.Minute
	}) {
		return deny("请更新并连接支持原节点重试的 EXE 或 Chrome 桥接客户端")
	}
	for _, job := range state.Jobs {
		if job.ID != source.ID && (job.WorkflowID == source.WorkflowID && job.NodeID == source.NodeID && canvasPending(job) || job.DeviceID == source.DeviceID && job.SessionID == source.SessionID && !canvasTerminal(job) && !job.WriteGrants["exec_intent"]) {
			return deny("当前任务或原会话还有未完成的提交，请先核对任务状态")
		}
	}
	return domain.CanvasVideoRetryStatus{Available: true, ExpiresAt: p.RetryHoldUntil}
}

// Separate session metadata holds an idle physical profile, not a pending write.
// Completed jobs remain reclaimable and installation may preserve the profile.
func holdCanvasReviewSession(state *domain.CanvasVideoState, job domain.CanvasVideoJob, now time.Time) {
	if !canvasReviewFailed(job) || !validCanvasCheckpoint(job, job.Checkpoint) {
		return
	}
	i := canvasSessionIndex(*state, job.DeviceID, job.SessionID)
	if i < 0 || state.Sessions[i].ProfileSequence == 0 || state.Sessions[i].Closed || state.Sessions[i].Cleaning || state.Sessions[i].Retired || state.Sessions[i].Attempts != 1 {
		return
	}
	if !slices.ContainsFunc(state.Devices, func(d domain.CanvasVideoDevice) bool { return d.ID == job.DeviceID && d.RetryVersion == 1 }) {
		return
	}
	for _, other := range state.Jobs {
		if other.ID != job.ID && other.DeviceID == job.DeviceID && other.SessionID == job.SessionID && !canvasReclaimable(other) {
			return
		}
	}
	held := []int{}
	for n, p := range state.Sessions {
		if p.DeviceID == job.DeviceID && !p.Closed && !p.RetryHoldUntil.IsZero() {
			held = append(held, n)
		}
	}
	slices.SortFunc(held, func(a, b int) int { return state.Sessions[a].RetryHoldUntil.Compare(state.Sessions[b].RetryHoldUntil) })
	if len(held) >= canvasRetryRetainedProfiles {
		// Do not accumulate profiles whose physical cleanup has failed. Expire
		// one idle retention, but require its closed acknowledgement first.
		for _, n := range held {
			if state.Sessions[n].RetryJobID == "" {
				state.Sessions[n].RetryHoldUntil = now
				break
			}
		}
		return
	}
	state.Sessions[i].RetryHoldUntil = now.Add(canvasRetryRetention)
}

func (s *service) CanvasVideoRetryStatus(ctx context.Context, workflowID, id string) (domain.CanvasVideoRetryStatus, error) {
	canvasMu := s.canvasUserMutex(ctx)
	u, err := workflowUser(ctx)
	if err != nil || s.canvasVideos == nil {
		return domain.CanvasVideoRetryStatus{}, ErrUnauthorized
	}
	f, err := s.loadDefinition(ctx, workflowID)
	if err != nil {
		return domain.CanvasVideoRetryStatus{}, err
	}
	canvasMu.Lock()
	defer canvasMu.Unlock()
	state, err := s.loadCanvasState(ctx, u.ID)
	if err != nil {
		return domain.CanvasVideoRetryStatus{}, err
	}
	i := canvasJobIndex(state, id, "")
	if i < 0 || state.Jobs[i].WorkflowID != workflowID {
		return domain.CanvasVideoRetryStatus{}, ErrRunNotFound
	}
	status := canvasRetryStatus(state, state.Jobs[i], time.Now())
	if status.Available && status.RunID == "" {
		if reason := canvasRetryWorkflowReason(f, state.Jobs[i]); reason != "" {
			return domain.CanvasVideoRetryStatus{Reason: reason}, nil
		}
	}
	return status, nil
}

// One explicit action produces one new run. Deduplication is a child lookup;
// no field of the original terminal job/checkpoint is changed, even on replay.
func (s *service) RetryCanvasVideo(ctx context.Context, workflowID, id string) (string, error) {
	canvasMu := s.canvasUserMutex(ctx)
	u, err := workflowUser(ctx)
	if err != nil || ctxutil.IsReadOnly(ctx) || s.canvasVideos == nil {
		return "", ErrUnauthorized
	}
	unlock := s.lockWorkflow(ctx, workflowID)
	defer unlock()
	f, err := s.loadLatest(ctx, workflowID)
	if err != nil {
		return "", err
	}
	canvasMu.Lock()
	initial, err := s.loadCanvasState(ctx, u.ID)
	si := canvasJobIndex(initial, id, "")
	canvasMu.Unlock()
	if err != nil {
		return "", err
	}
	if si < 0 || initial.Jobs[si].WorkflowID != workflowID {
		return "", ErrRunNotFound
	}
	if child := canvasRetryChild(initial, initial.Jobs[si]); child != "" {
		return child, nil
	}
	if err = s.otherVideoRunConflict(ctx, workflowID, initial.Jobs[si].NodeID, "canvas"); err != nil {
		return "", err
	}
	canvasMu.Lock()
	defer canvasMu.Unlock()
	state, err := s.loadCanvasState(ctx, u.ID)
	if err != nil {
		return "", err
	}
	i := canvasJobIndex(state, id, "")
	if i < 0 || state.Jobs[i].WorkflowID != workflowID {
		return "", ErrRunNotFound
	}
	source := state.Jobs[i]
	status := canvasRetryStatus(state, source, time.Now())
	if !status.Available {
		return "", canvasError(status.Reason)
	}
	if status.RunID != "" {
		return status.RunID, nil
	}
	if reason := canvasRetryWorkflowReason(f, source); reason != "" {
		return "", canvasError(reason)
	}
	if len(state.Jobs) >= 1000 {
		return "", canvasError("画布协议任务记录已达上限")
	}
	runID := "cv_" + randHex(16)
	cp := cloneCanvasCheckpoint(source.Checkpoint)
	cp.JobID, cp.Attempt, cp.Phase, cp.Stage, cp.Submission = runID, 1, "preparing", "node_ready", "none"
	cp.RequestID, cp.TaskIDs, cp.DeadlineAt = "", domain.CanvasVideoTaskIDs{}, time.Now().Add(20*time.Minute).UnixMilli()
	marker := fmt.Sprintf("%s:%d", source.ID, source.Attempt)
	if source.RetrySource != nil {
		marker = source.RetrySource.Marker
	}
	retry := &domain.CanvasVideoRetrySource{JobID: source.ID, Attempt: source.Attempt, Marker: marker, RequestID: source.Checkpoint.RequestID, TaskIDs: source.Checkpoint.TaskIDs}
	prior := source.Run.States[source.NodeID]
	run := RunDTO{ID: runID, VideoNodeID: source.NodeID, Status: "running", StartedAt: time.Now().Format(time.RFC3339Nano), States: map[string]NodeRunDTO{source.NodeID: {Status: "queued", VideoProgress: canvasProgress("queued", ""), InputSnapshot: prior.InputSnapshot, VideoSnapshot: prior.VideoSnapshot}}, Logs: []LogEntry{}}
	job := domain.CanvasVideoJob{ID: runID, Attempt: 1, WorkflowID: workflowID, NodeID: source.NodeID, DeviceID: source.DeviceID, SessionID: source.SessionID, Title: source.Title, Prompt: source.Prompt, Params: source.Params, References: append([]domain.CanvasVideoReference(nil), source.References...), RetrySource: retry, Checkpoint: cp, Phase: "queued", Submission: "none", Revision: 1, BillingPolicy: "personal_unbilled", Run: run}
	state.Jobs = append(state.Jobs, job)
	state.Sessions[canvasSessionIndex(state, source.DeviceID, source.SessionID)].RetryJobID = runID
	return runID, s.saveCanvasState(ctx, u.ID, state)
}

func canvasReusedReference(j domain.CanvasVideoJob, index int, receipt domain.CanvasVideoReferenceCheckpoint) bool {
	return j.RetrySource != nil && j.Checkpoint != nil && index < len(j.Checkpoint.References) && receipt.Phase == "registered" && reflect.DeepEqual(receipt, j.Checkpoint.References[index])
}

// Retry jobs cannot create/upload/register. With no grant issued by the server,
// stopping this new attempt proves that it never dispatched a remote mutation.
// A granted or ambiguous remote submission retains the existing protection.
func canvasRetryUnsubmitted(j domain.CanvasVideoJob) bool {
	cp := j.Checkpoint
	return j.RetrySource != nil && j.Phase == "stopped" && len(j.WriteGrants) == 0 && cp != nil &&
		j.Submission != "accepted" && cp.Submission != "accepted" && cp.TaskIDs == (domain.CanvasVideoTaskIDs{}) &&
		slices.Contains([]string{"node_ready", "exec_intent"}, cp.Stage) && validCanvasCheckpoint(j, cp)
}
