package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"math"
	"reflect"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
)

func canvasWork(j domain.CanvasVideoJob) *domain.CanvasVideoWork {
	work := &domain.CanvasVideoWork{ReferenceRecovery: j.ReferenceRecovery, Reclaimable: canvasReclaimable(j), Paused: j.Paused, BatchID: j.BatchID, SessionID: j.SessionID, ID: j.ID, Attempt: j.Attempt, DeviceID: j.DeviceID, Title: j.Title, Prompt: j.Prompt, Params: j.Params, References: append([]domain.CanvasVideoReference(nil), j.References...), Phase: j.Phase, Submission: j.Submission, Diagnostic: cloneCanvasDiagnostic(j.Diagnostic), Checkpoint: cloneCanvasCheckpoint(j.Checkpoint), Revision: j.Revision}
	if j.RetrySource != nil {
		copy := *j.RetrySource
		work.RetrySource = &copy
	}
	return work
}

func validCanvasDiagnostic(diagnostic *domain.CanvasVideoDiagnostic) bool {
	return diagnostic.Valid()
}

func cloneCanvasDiagnostic(diagnostic *domain.CanvasVideoDiagnostic) *domain.CanvasVideoDiagnostic {
	return diagnostic.Clone()
}
func (s *service) ClaimCanvasVideo(ctx context.Context, token string) (*domain.CanvasVideoWork, error) {
	ctx, finishTiming := s.traceCanvasRequest(ctx, "claim")
	defer finishTiming()
	canvasMu := s.canvasTokenMutex(ctx, token)
	var reconcileErr error
	ctx, reconcileErr = s.reconcileCanvasDevice(ctx, token)
	if reconcileErr != nil {
		return nil, reconcileErr
	}
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	owner, device, state, err := s.canvasAuth(ctx, token)
	if err != nil {
		return nil, err
	}
	if !canvasConnectionAccepts(state, device) {
		return nil, canvasError("该连接已暂停领取，请在辅助程序显式开始领取")
	}
	client := domain.CanvasClient(ctx)
	if client.Version != "" && !validCanvasClientVersion(client.Version) {
		return nil, canvasError("客户端版本无效")
	}
	metadataChanged := false
	// Claim is also the heartbeat. Existing paired clients can advertise an
	// upgraded binary without rotating their token or disturbing old jobs.
	for i := range state.Devices {
		if state.Devices[i].ID == device {
			old := state.Devices[i]
			if client.Version != "" {
				state.Devices[i].Version = client.Version
			}
			state.Devices[i].ReferencesVersion = client.ReferencesVersion
			state.Devices[i].RetryVersion = client.RetryVersion
			metadataChanged = old.Version != state.Devices[i].Version || old.ReferencesVersion != state.Devices[i].ReferencesVersion || old.RetryVersion != state.Devices[i].RetryVersion
		}
	}
	for i := range state.Jobs {
		j := &state.Jobs[i]
		if j.DeviceID != device || canvasTerminal(*j) {
			continue
		}
		// 新批次只能由支持独立领取和持久会话绑定的工作器执行。
		if j.BatchID != "" || j.SessionID != "" {
			continue
		}
		if j.Phase == "attention" || j.Phase == "review" {
			if metadataChanged {
				return nil, s.saveCanvasState(ctx, owner, state)
			}
			return nil, nil
		}
		if canvasNeedsReferences(*j) && !domain.CanvasReferencesCapable(ctx) {
			if metadataChanged {
				return nil, s.saveCanvasState(ctx, owner, state)
			}
			return nil, nil
		}
		if j.Phase == "queued" {
			j.Phase = "preparing"
			j.Revision++
			metadataChanged = true
		}
		if metadataChanged {
			if err = s.saveCanvasState(ctx, owner, state); err != nil {
				return nil, err
			}
		}
		return canvasWork(*j), nil
	}
	if metadataChanged {
		return nil, s.saveCanvasState(ctx, owner, state)
	}
	return nil, nil
}
func (s *service) CanvasVideoJob(ctx context.Context, token, id string) (*domain.CanvasVideoWork, error) {
	ctx, finishTiming := s.traceCanvasRequest(ctx, "get_job")
	defer finishTiming()
	canvasMu := s.canvasTokenMutex(ctx, token)
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	owner, device, state, err := s.canvasAuth(ctx, token)
	if err != nil {
		return nil, err
	}
	i := canvasJobIndex(state, id, device)
	if i < 0 {
		return nil, ErrRunNotFound
	}
	if !canvasWorkerMatches(ctx, state.Jobs[i]) {
		return nil, ErrUnauthorized
	}
	if state.Jobs[i].RetrySource != nil && domain.CanvasClient(ctx).RetryVersion != 1 {
		return nil, canvasError("请更新客户端以执行原节点重试")
	}
	if state.Jobs[i].SessionID != "" && !canvasTerminal(state.Jobs[i]) && time.Until(state.Jobs[i].LeaseUntil) < time.Minute {
		state.Jobs[i].LeaseUntil = time.Now().Add(2 * time.Minute)
		if err := s.writeCanvasState(ctx, owner, state); err != nil {
			return nil, err
		}
	}
	if canvasNeedsReferences(state.Jobs[i]) && !domain.CanvasReferencesCapable(ctx) {
		return nil, canvasError("请更新画布协议客户端以处理原参考素材任务")
	}
	return canvasWork(state.Jobs[i]), nil
}
func (s *service) canvasWorkerContext(ctx context.Context, token, id string) (context.Context, string, error) {
	canvasMu := s.canvasTokenMutex(ctx, token)
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	owner, device, state, err := s.canvasAuth(ctx, token)
	if err != nil {
		return ctx, "", err
	}
	i := canvasJobIndex(state, id, device)
	if i < 0 || domain.CanvasAttempt(ctx) == 0 || domain.CanvasAttempt(ctx) != state.Jobs[i].Attempt {
		return ctx, "", ErrRunNotFound
	}
	if !canvasWorkerMatches(ctx, state.Jobs[i]) {
		return ctx, "", ErrUnauthorized
	}
	if state.Jobs[i].RetrySource != nil && domain.CanvasClient(ctx).RetryVersion != 1 {
		return ctx, "", canvasError("请更新客户端以执行原节点重试")
	}
	if canvasNeedsReferences(state.Jobs[i]) && !domain.CanvasReferencesCapable(ctx) {
		return ctx, "", canvasError("请更新画布协议客户端以处理原参考素材任务")
	}
	return s.cacheCanvasAuth(ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: owner}), token, owner, device, state), state.Jobs[i].WorkflowID, nil
}
func validCanvasCheckpoint(j domain.CanvasVideoJob, cp *domain.CanvasVideoCheckpoint) bool {
	if cp == nil {
		return false
	}
	if cp.SchemaVersion != 1 || cp.JobID != j.ID || cp.Attempt != j.Attempt || cp.DeadlineAt <= 0 {
		return false
	}
	if !validCanvasReferenceCheckpoints(j, cp) {
		return false
	}
	if r := j.RetrySource; r != nil && (cp.RequestID != "" && cp.RequestID == r.RequestID || cp.Submission == "accepted" && cp.TaskIDs == r.TaskIDs) {
		return false
	}
	if j.Checkpoint == nil && cp.DeadlineAt > time.Now().Add(95*time.Minute).UnixMilli() {
		return false
	}
	for _, v := range []string{cp.ConversationID, cp.WorkspaceID, cp.IDGenSession, cp.ItemID, cp.RequestID, cp.TaskIDs.CanvasID, cp.TaskIDs.CanvasSubID} {
		if v != "" && !canvasID.MatchString(v) {
			return false
		}
	}
	if cp.WorkspaceVersion != "" {
		for _, r := range cp.WorkspaceVersion {
			if r < '0' || r > '9' {
				return false
			}
		}
	}
	if !slices.Contains([]string{"preparing", "submitting", "accepted", "generating", "downloading", "review", "attention", "failed"}, cp.Phase) || !slices.Contains([]string{"none", "intent", "accepted", "unknown", "rejected"}, cp.Submission) || !slices.Contains([]string{"new", "preparing", "create_intent", "workspace_ready", "node_intent", "node_ready", "exec_intent", "accepted", "received", "generating", "downloading"}, cp.Stage) {
		return false
	}
	if old := j.Checkpoint; old != nil {
		ranks := map[string]int{"new": 0, "preparing": 0, "create_intent": 1, "workspace_ready": 2, "node_intent": 3, "node_ready": 4, "exec_intent": 5, "accepted": 6, "generating": 6, "downloading": 6, "received": 7}
		if ranks[cp.Stage] < ranks[old.Stage] {
			return false
		}
		if old.DeadlineAt != cp.DeadlineAt {
			return false
		}
		for _, pair := range [][2]string{{old.ConversationID, cp.ConversationID}, {old.WorkspaceID, cp.WorkspaceID}, {old.IDGenSession, cp.IDGenSession}, {old.ItemID, cp.ItemID}, {old.RequestID, cp.RequestID}, {old.TaskIDs.CanvasID, cp.TaskIDs.CanvasID}, {old.TaskIDs.CanvasSubID, cp.TaskIDs.CanvasSubID}} {
			if pair[0] != "" && pair[0] != pair[1] {
				return false
			}
		}
		if old.Submission == "accepted" && cp.Submission != "accepted" {
			return false
		}
		if old.RequestID != "" && cp.Submission == "none" {
			return false
		}
	}
	return true
}
func canvasHasReceipt(cp *domain.CanvasVideoCheckpoint) bool {
	return cp != nil && cp.ConversationID != "" && cp.WorkspaceID != "" && cp.ItemID != "" && cp.RequestID != "" && cp.TaskIDs.CanvasID != "" && cp.TaskIDs.CanvasSubID != "" && cp.Submission == "accepted"
}
func (s *service) UpdateCanvasVideo(ctx context.Context, token, id string, event domain.CanvasVideoEvent) error {
	ctx, finishTiming := s.traceCanvasRequest(ctx, "events")
	defer finishTiming()
	canvasMu := s.canvasTokenMutex(ctx, token)
	ctx, wf, err := s.canvasWorkerContext(ctx, token, id)
	if err != nil {
		return err
	}
	unlock := s.lockCanvasWorkflowTimed(ctx, wf)
	defer unlock()
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	owner, device, state, err := s.canvasAuth(ctx, token)
	if err != nil {
		return err
	}
	i := canvasJobIndex(state, id, device)
	if i < 0 || state.Jobs[i].Attempt != domain.CanvasAttempt(ctx) {
		return ErrRunNotFound
	}
	j := &state.Jobs[i]
	if !validCanvasDiagnostic(event.Diagnostic) {
		return canvasError("客户端诊断字段无效")
	}
	if !canvasWorkerMatches(ctx, *j) {
		return ErrUnauthorized
	}
	if !canvasUploadDiagnosticMatches(*j, event.Diagnostic) {
		return canvasError("上传诊断不属于本任务的素材或继续许可")
	}
	event.Diagnostic = canvasMergeUploadDiagnostic(j.Diagnostic, event.Diagnostic)
	if event.Diagnostic != nil && (!event.Diagnostic.Valid() || !canvasUploadDiagnosticMatches(*j, event.Diagnostic)) {
		return canvasError("上传诊断与原任务不一致")
	}
	if event.Reason == "quota_exhausted" && j.SessionID != "" {
		if index := canvasSessionIndex(state, device, j.SessionID); index >= 0 {
			state.Sessions[index].Retired = true
		}
	}
	if event.GenerationPercent != nil {
		// Progress cannot advance a phase, change a checkpoint, or revive a task.
		// The normal poll first saves its complete original-node receipt, then
		// reports only the percentage observed for that exact checkpoint.
		value := *event.GenerationPercent
		if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > 100 || event.Phase != "generating" || event.Reason != "" || event.Diagnostic != nil {
			return canvasError("生成进度字段无效")
		}
		if j.Phase != "generating" || j.Submission != "accepted" || !j.WriteGrants["exec_intent"] || !canvasHasReceipt(j.Checkpoint) || event.Checkpoint == nil || !reflect.DeepEqual(j.Checkpoint, event.Checkpoint) || !validCanvasCheckpoint(*j, event.Checkpoint) {
			return canvasError("生成进度缺少本任务的原节点回执")
		}
		if j.GenerationPercent != nil && value <= *j.GenerationPercent {
			return nil
		}
		j.GenerationPercent = &value
		j.Revision++
		return s.saveCanvasState(ctx, owner, state)
	}
	diagnosticChanged := event.Diagnostic != nil && !reflect.DeepEqual(j.Diagnostic, event.Diagnostic)
	if j.Phase == event.Phase && (event.Checkpoint == nil || reflect.DeepEqual(j.Checkpoint, event.Checkpoint)) && (event.Reason == "" || event.Reason == j.Reason) && !diagnosticChanged {
		s.enqueueCanvasUsage(owner, state)
		return nil
	}
	if canvasTerminal(*j) {
		return canvasError("任务已结束，不能继续更新")
	}
	if !slices.Contains([]string{"preparing", "submitting", "accepted", "generating", "downloading", "attention", "review", "failed"}, event.Phase) {
		return canvasError("客户端任务阶段无效")
	}
	if event.Checkpoint != nil {
		if !validCanvasCheckpoint(*j, event.Checkpoint) {
			return canvasError("任务检查点无效或身份已经变化")
		}
		if event.Checkpoint.Phase != event.Phase {
			return canvasError("检查点阶段不一致")
		}
	}
	cp := j.Checkpoint
	if event.Checkpoint != nil {
		cp = event.Checkpoint
	}
	if event.Diagnostic != nil && event.Diagnostic.Stage == "generation_poll" && (j.Submission != "accepted" || !canvasHasReceipt(cp) || !j.WriteGrants["exec_intent"]) {
		return canvasError("生成失败诊断缺少原任务的完整受理回执")
	}
	if j.Phase == event.Phase && (event.Checkpoint == nil || reflect.DeepEqual(j.Checkpoint, event.Checkpoint)) {
		changed := false
		if canvasReasons[event.Reason] != "" {
			j.Reason = event.Reason
			changed = true
		}
		if diagnosticChanged {
			j.Diagnostic = cloneCanvasDiagnostic(event.Diagnostic)
			changed = true
		}
		if changed {
			j.Revision++
		}
		return s.saveCanvasState(ctx, owner, state)
	}
	if j.Phase == "attention" || j.Phase == "review" {
		return canvasError("请先在画布协议连接中继续原任务")
	}
	if event.Phase == "submitting" {
		if cp == nil || cp.Stage != "exec_intent" || cp.Submission != "intent" || cp.ConversationID == "" || cp.WorkspaceID == "" || cp.ItemID == "" || cp.RequestID == "" || j.Submission == "accepted" || j.Submission == "unknown" {
			return canvasError("提交许可缺少原节点身份或存在未知提交")
		}
	}
	if slices.Contains([]string{"accepted", "generating", "downloading"}, event.Phase) && (!canvasHasReceipt(cp) || !j.WriteGrants["exec_intent"] || (j.Submission != "intent" && j.Submission != "accepted" && j.Submission != "unknown")) {
		return canvasError("尚无本任务的完整受理回执")
	}
	if event.Phase == "preparing" && (j.Submission != "none" || j.Phase != "preparing") {
		return canvasError("已有提交意图，不能重新准备")
	}
	if event.Phase == "failed" && (j.Submission == "intent" || j.Submission == "unknown") && (cp == nil || cp.Submission != "rejected") {
		return canvasError("提交结果未知，不能标记为明确失败")
	}
	if event.Phase == "failed" && cp != nil {
		for _, ref := range cp.References {
			if ref.Phase == "intent" && j.WriteGrants["reference:"+ref.AssetID] || ref.Phase == "register_intent" && j.WriteGrants["register:"+ref.AssetID] {
				return canvasError("参考素材操作结果未知，不能标记为明确失败")
			}
		}
	}
	if event.Checkpoint != nil {
		j.Checkpoint = cloneCanvasCheckpoint(event.Checkpoint)
	}
	if event.Diagnostic != nil {
		j.Diagnostic = cloneCanvasDiagnostic(event.Diagnostic)
	}
	if event.Reason != "" && canvasReasons[event.Reason] == "" {
		event.Reason = "worker_error"
	}
	j.Reason = event.Reason
	if j.Reason == "" {
		if event.Phase == "review" {
			j.Reason = "submission_unknown"
			if cp != nil && cp.Stage == "create_intent" {
				j.Reason = "create_unknown"
			} else if cp != nil && cp.Stage == "node_intent" {
				j.Reason = "node_unknown"
			}
		} else if event.Phase == "failed" {
			j.Reason = "generation_failed"
		}
	}
	// Legacy already-accepted jobs keep their original progress behavior.
	if j.GenerationStartedAt == nil && j.Submission != "accepted" && cp != nil && cp.Submission == "accepted" && slices.Contains([]string{"accepted", "generating", "downloading"}, event.Phase) {
		started := time.Now().UTC()
		j.GenerationStartedAt = &started
	}
	j.Phase = event.Phase
	j.Revision++
	if cp != nil {
		j.Submission = cp.Submission
	}
	if event.Phase == "review" && j.Submission == "intent" {
		j.Submission = "unknown"
	}
	if event.Phase == "failed" {
		j.Run.Status = "failed"
		j.Run.FinishedAt = nowStr()
		st := j.Run.States[j.NodeID]
		st.Status = "failed"
		st.Error = canvasReasons[event.Reason]
		if st.Error == "" {
			st.Error = canvasReasons["generation_failed"]
		}
		st.VideoProgress = canvasProgress("failed", event.Reason)
		if event.Reason == "generation_failed" {
			st.CanvasFailure = cloneCanvasDiagnostic(j.Diagnostic)
		}
		j.Run.States[j.NodeID] = st
	}
	if event.Phase == "failed" {
		holdCanvasReviewSession(&state, *j, time.Now())
	}
	if err = s.saveCanvasState(ctx, owner, state); err != nil {
		return err
	}
	if canvasTerminal(*j) {
		if err = s.publishCanvasVideo(ctx, j); err != nil {
			return err
		}
		return s.saveCanvasState(ctx, owner, state)
	}
	return nil
}

// Every remote mutation requires one durable grant, in addition to its saved
// intent. A lost permit response remains consumed: another caller may observe
// the original operation, but cannot gain permission to perform it again.
func (s *service) PermitCanvasVideo(ctx context.Context, token, id, stage string) (map[string]bool, error) {
	ctx, finishTiming := s.traceCanvasRequest(ctx, "permit")
	defer finishTiming()
	canvasMu := s.canvasTokenMutex(ctx, token)
	referenceStage := strings.HasPrefix(stage, "reference:") || strings.HasPrefix(stage, "register:")
	if !referenceStage && !slices.Contains([]string{"create_intent", "node_intent", "exec_intent"}, stage) {
		return nil, canvasError("写操作许可阶段无效")
	}
	ctx, wf, err := s.canvasWorkerContext(ctx, token, id)
	if err != nil {
		return nil, err
	}
	unlock := s.lockCanvasWorkflowTimed(ctx, wf)
	defer unlock()
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	owner, device, state, err := s.canvasAuth(ctx, token)
	if err != nil {
		return nil, err
	}
	if !canvasConnectionAccepts(state, device) {
		return map[string]bool{"allowed": false, "stopped": true}, nil
	}
	i := canvasJobIndex(state, id, device)
	if i < 0 || state.Jobs[i].Attempt != domain.CanvasAttempt(ctx) {
		return nil, ErrRunNotFound
	}
	j := &state.Jobs[i]
	if canvasTerminal(*j) || j.Phase == "review" || j.Phase == "attention" {
		return nil, canvasError("任务已暂停或结束，不能授予写操作许可")
	}
	if !canvasWorkerMatches(ctx, *j) {
		return nil, ErrUnauthorized
	}
	if j.BatchID != "" {
		f, err := s.loadDefinition(ctx, wf)
		if err != nil {
			return nil, err
		}
		if f.VideoBatch == nil || f.VideoBatch.Batch.ID != j.BatchID {
			return nil, canvasError("原批次已变化")
		}
		items := f.VideoBatch.Batch.Items
		index := slices.IndexFunc(items, func(i domain.VideoBatchItem) bool { return i.RunID == j.ID && i.NodeID == j.NodeID })
		if index < 0 || items[index].StopRequested || f.VideoBatch.Batch.Status == "cancelled" {
			return map[string]bool{"allowed": false, "stopped": true}, nil
		}
		if f.VideoBatch.Batch.Status != "running" {
			return map[string]bool{"allowed": false, "paused": true}, nil
		}
	}
	if j.WriteGrants[stage] {
		return map[string]bool{"allowed": false}, nil
	}
	validIntent := j.Checkpoint != nil && j.Checkpoint.Stage == stage && (stage != "exec_intent" || j.Phase == "submitting" && j.Submission == "intent") && (stage == "exec_intent" || j.Phase == "preparing")
	if referenceStage {
		parts := strings.SplitN(stage, ":", 2)
		validIntent = j.Checkpoint != nil && j.Checkpoint.Stage == "workspace_ready" && j.Checkpoint.WorkspaceID != "" && j.Checkpoint.ConversationID != "" && j.Phase == "preparing" && j.Submission == "none"
		found := false
		if validIntent {
			for _, ref := range j.Checkpoint.References {
				if ref.AssetID == parts[1] && (parts[0] == "reference" && ref.Phase == "intent" || parts[0] == "register" && ref.Phase == "register_intent" && j.WriteGrants["reference:"+ref.AssetID]) {
					found = true
				}
			}
		}
		validIntent = validIntent && found
	}
	if !validIntent {
		return nil, canvasError("原操作意图尚未持久保存，不能授予许可")
	}
	if j.RetrySource != nil && (stage != "exec_intent" || domain.CanvasClient(ctx).RetryVersion != 1) {
		return nil, canvasError("原节点重试只允许一次新的生成提交，不能重新上传或创建节点")
	}
	if stage == "exec_intent" && j.SessionID != "" {
		index := canvasSessionIndex(state, device, j.SessionID)
		if index < 0 || state.Sessions[index].Retired || state.Sessions[index].Attempts >= 2 {
			return map[string]bool{"allowed": false}, nil
		}
		state.Sessions[index].Attempts++
		state.Sessions[index].Retired = state.Sessions[index].Attempts >= 2
		if j.RetrySource != nil {
			state.Sessions[index].RetryHoldUntil = time.Time{}
			state.Sessions[index].RetryJobID = ""
		}
	}
	if j.WriteGrants == nil {
		j.WriteGrants = map[string]bool{}
	}
	j.WriteGrants[stage] = true
	j.Revision++
	if err = s.saveCanvasState(ctx, owner, state); err != nil {
		return nil, err
	}
	return map[string]bool{"allowed": true}, nil
}
func (s *service) ResumeCanvasVideo(ctx context.Context, id string) error {
	canvasMu := s.canvasUserMutex(ctx)
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	if ctxutil.IsReadOnly(ctx) || s.canvasVideos == nil {
		return ErrUnauthorized
	}
	s.lockCanvasTimed(ctx, canvasMu)
	state, err := s.loadCanvasState(ctx, u.ID)
	i := canvasJobIndex(state, id, "")
	canvasMu.Unlock()
	if err != nil {
		return err
	}
	if i < 0 {
		return ErrRunNotFound
	}
	wf := state.Jobs[i].WorkflowID
	unlock := s.lockCanvasWorkflowTimed(ctx, wf)
	defer unlock()
	if _, err = s.loadDefinition(ctx, wf); err != nil {
		return err
	}
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	state, err = s.loadCanvasState(ctx, u.ID)
	if err != nil {
		return err
	}
	i = canvasJobIndex(state, id, "")
	if i < 0 {
		return ErrRunNotFound
	}
	j := &state.Jobs[i]
	if j.Phase != "attention" && j.Phase != "review" {
		return canvasError("任务当前无需继续，或已经结束")
	}
	if j.ResultWriteIntent && j.ResultAssetID == "" {
		return canvasError(canvasReasons["storage_unknown"])
	}
	// Only a real user continuation may resume the same page-local SDK upload.
	// No write grant, checkpoint, session identity or generation budget is reset.
	if canvasReferenceContinuable(*j) {
		if j.ReferenceRecovery >= 9007199254740991 {
			return canvasError("继续核对次数异常，请联系本站客服")
		}
		j.ReferenceRecovery++
	}
	if j.Checkpoint == nil {
		j.Phase = "preparing"
	} else if canvasHasReceipt(j.Checkpoint) {
		j.Phase = "generating"
	} else {
		j.Phase = "preparing"
	}
	j.Reason = ""
	j.Revision++
	return s.saveCanvasState(ctx, u.ID, state)
}

func canvasReferenceContinuable(j domain.CanvasVideoJob) bool {
	c := j.Checkpoint
	if j.Reason != "reference_upload_unknown" || c == nil || c.Stage != "workspace_ready" || c.ItemID != "" || c.Submission != "none" || j.WriteGrants["exec_intent"] {
		return false
	}
	for _, ref := range c.References {
		if ref.Phase == "intent" && j.WriteGrants["reference:"+ref.AssetID] {
			return true
		}
	}
	return false
}

func (s *service) CompleteCanvasVideo(ctx context.Context, token, id string, data []byte) error {
	canvasMu := s.canvasTokenMutex(ctx, token)
	ctx, wf, err := s.canvasWorkerContext(ctx, token, id)
	if err != nil {
		return err
	}
	unlock := s.lockCanvasWorkflowTimed(ctx, wf)
	defer unlock()
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	owner, device, state, err := s.canvasAuth(ctx, token)
	if err != nil {
		return err
	}
	i := canvasJobIndex(state, id, device)
	if i < 0 || state.Jobs[i].Attempt != domain.CanvasAttempt(ctx) {
		return ErrRunNotFound
	}
	j := &state.Jobs[i]
	if j.Phase == "done" && j.Published {
		return nil
	}
	if !canvasWorkerMatches(ctx, *j) {
		return ErrUnauthorized
	}
	if j.Phase != "downloading" && j.Phase != "saving" && j.Phase != "done" {
		return canvasError("任务未确认结果，不能回传")
	}
	if !canvasHasReceipt(j.Checkpoint) || !j.WriteGrants["exec_intent"] {
		return canvasError("本任务受理身份未确认")
	}
	mime := "video/mp4"
	if len(data) >= 16 && string(data[:4]) == "\x1a\x45\xdf\xa3" {
		mime = "video/webm"
	}
	if len(data) < 16 || len(data) > 200<<20 || (mime == "video/mp4" && string(data[4:8]) != "ftyp") {
		return canvasError("视频文件无效，须回传 MP4 或 WebM 原文件")
	}
	digest := sha256.Sum256(data)
	hash := hex.EncodeToString(digest[:])
	if j.ResultHash != "" && j.ResultHash != hash {
		return canvasError("同一任务回传内容已变化")
	}
	if j.ResultAssetID == "" {
		if j.ResultWriteIntent {
			return canvasError(canvasReasons["storage_unknown"])
		}
		if s.assetSink == nil {
			return canvasError("视频资产存储暂不可用")
		}
		j.ResultWriteIntent = true
		j.ResultHash = hash
		j.Phase = "saving"
		j.Revision++
		if err = s.saveCanvasState(ctx, owner, state); err != nil {
			return err
		}
		name := contract.GeneratedAssetName(j.Title, mime, "result.mp4")
		// Keep the workflow lock, but do not hold the cross-user registry mutex
		// during an asset/OSS network call. The durable intent fences retries.
		canvasMu.Unlock()
		assetID, savedName, saveErr := func() (string, string, error) {
			defer s.lockCanvasTimed(ctx, canvasMu)
			return s.assetSink.SaveAsset(ctx, "工作流产物", name, data)
		}()
		persistCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
		defer cancel()
		ctx = persistCtx
		state, err = s.loadCanvasState(ctx, owner)
		if err != nil {
			return err
		}
		i = canvasJobIndex(state, id, device)
		if i < 0 || state.Jobs[i].Attempt != domain.CanvasAttempt(ctx) || state.Jobs[i].Phase != "saving" {
			return ErrRunNotFound
		}
		j = &state.Jobs[i]
		if saveErr != nil {
			j.Phase = "attention"
			j.Reason = "storage_unknown"
			_ = s.saveCanvasState(context.WithoutCancel(ctx), owner, state)
			return canvasError(canvasReasons["storage_unknown"])
		}
		j.ResultAssetID, j.ResultName = assetID, savedName
		if err = s.saveCanvasState(ctx, owner, state); err != nil {
			return err
		}
	}
	st := j.Run.States[j.NodeID]
	st.Status = "done"
	st.Error = ""
	st.Output = j.ResultName
	st.OutputAssetID = j.ResultAssetID
	st.OutputMime = mime
	st.GenerationID = j.ID + ":" + j.NodeID
	st.Queue = nil
	st.VideoProgress = canvasProgress("done", "")
	if started, e := time.Parse(time.RFC3339, j.Run.StartedAt); e == nil {
		st.DurationMs = time.Since(started).Milliseconds()
	}
	j.Run.States[j.NodeID] = st
	j.Run.Status = "done"
	j.Run.FinishedAt = nowStr()
	j.Phase = "done"
	j.Reason = ""
	j.Revision++
	if err = s.saveCanvasState(ctx, owner, state); err != nil {
		return err
	}
	if err = s.publishCanvasVideo(ctx, j); err != nil {
		return err
	}
	return s.saveCanvasState(ctx, owner, state)
}

func (s *service) CanvasVideoUploadCheck(ctx context.Context, token, id string) error {
	canvasMu := s.canvasTokenMutex(ctx, token)
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	_, device, state, err := s.canvasAuth(ctx, token)
	if err != nil {
		return err
	}
	i := canvasJobIndex(state, id, device)
	if i < 0 || domain.CanvasAttempt(ctx) == 0 || domain.CanvasAttempt(ctx) != state.Jobs[i].Attempt {
		return ErrRunNotFound
	}
	j := state.Jobs[i]
	if !canvasWorkerMatches(ctx, j) {
		return ErrUnauthorized
	}
	if canvasNeedsReferences(j) && !domain.CanvasReferencesCapable(ctx) {
		return canvasError("请更新画布协议客户端以回传原参考素材任务")
	}
	if !slices.Contains([]string{"downloading", "saving", "done"}, j.Phase) || !canvasHasReceipt(j.Checkpoint) || !j.WriteGrants["exec_intent"] {
		return canvasError("原任务尚未确认结果，不能回传")
	}
	return nil
}

// Workflow lock and canvas mutex are held. GenerationID deduplicates publication.
func (s *service) publishCanvasVideo(ctx context.Context, j *domain.CanvasVideoJob) error {
	if j.Published {
		return nil
	}
	f, err := s.repo.Load(ctx, j.WorkflowID)
	if err != nil {
		return err
	}
	archiveNodeResults(&f.Workflow, []RunDTO{j.Run})
	for i := range f.Workflow.Nodes {
		if f.Workflow.Nodes[i].ID == j.NodeID && j.Phase == "done" {
			f.Workflow.Nodes[i].ResultCurrentID = ""
		}
	}
	runs := []RunDTO{j.Run}
	for _, r := range f.Runs {
		if r.ID != j.ID && len(runs) < maxRunHistory {
			runs = append(runs, r)
		}
	}
	f.LastRun = &j.Run
	f.Runs = runs
	if err = s.repo.Store(ctx, f); err != nil {
		return err
	}
	j.Published = true
	return nil
}

// Reconcile durable terminal records before claiming new work. This only
// publishes known results; it never creates, submits or resumes generation.
func (s *service) reconcileCanvasDevice(ctx context.Context, token string) (context.Context, error) {
	canvasMu := s.canvasTokenMutex(ctx, token)
	s.lockCanvasTimed(ctx, canvasMu)
	owner, device, state, err := s.canvasAuth(ctx, token)
	if err == nil {
		ctx = s.cacheCanvasAuth(ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: owner}), token, owner, device, state)
	}
	canvasMu.Unlock()
	if err != nil {
		return ctx, err
	}
	for _, candidate := range state.Jobs {
		if candidate.DeviceID != device || !canvasTerminal(candidate) || candidate.Published {
			continue
		}
		unlock := s.lockCanvasWorkflowTimed(ctx, candidate.WorkflowID)
		s.lockCanvasTimed(ctx, canvasMu)
		latest, loadErr := s.loadCanvasState(ctx, owner)
		if loadErr == nil {
			index := canvasJobIndex(latest, candidate.ID, device)
			if index >= 0 {
				j := &latest.Jobs[index]
				if canvasTerminal(*j) && !j.Published {
					loadErr = s.publishCanvasVideo(ctx, j)
					if loadErr == nil {
						loadErr = s.saveCanvasState(ctx, owner, latest)
					}
				}
			}
		}
		canvasMu.Unlock()
		unlock()
		if loadErr != nil {
			return ctx, loadErr
		}
	}
	return ctx, nil
}
func (s *service) stopCanvasVideo(ctx context.Context, wf, id string) error {
	unlock := s.lockCanvasWorkflowTimed(ctx, wf)
	defer unlock()
	return s.stopCanvasVideoLocked(ctx, wf, id)
}

func (s *service) stopCanvasVideoLocked(ctx context.Context, wf, id string) error {
	canvasMu := s.canvasUserMutex(ctx)
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	if ctxutil.IsReadOnly(ctx) || s.canvasVideos == nil {
		return ErrUnauthorized
	}
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	state, err := s.loadCanvasState(ctx, u.ID)
	if err != nil {
		return err
	}
	i := canvasJobIndex(state, id, "")
	if i < 0 || state.Jobs[i].WorkflowID != wf {
		return ErrRunNotFound
	}
	j := &state.Jobs[i]
	if canvasTerminal(*j) {
		return nil
	}
	markCanvasJobStopped(&state, j)
	if err = s.saveCanvasState(ctx, u.ID, state); err != nil {
		return err
	}
	if err = s.publishCanvasVideo(ctx, j); err != nil {
		return err
	}
	return s.saveCanvasState(ctx, u.ID, state)
}

func (s *service) saveCanvasState(ctx context.Context, owner int64, state domain.CanvasVideoState) error {
	account := s.canvasAccount(owner)
	if account.usageStamps == nil {
		account.usageStamps = map[string]canvasUsageStamp{}
	}
	stamps := account.usageStamps
	for i := range state.Jobs {
		j := &state.Jobs[i]
		if previous, ok := stamps[j.ID]; !ok || previous != canvasAuditStamp(*j) {
			record := canvasUsageRecord(ctx, owner, *j, state, time.Now())
			if !reflect.DeepEqual(j.UsageRecord, &record) {
				j.UsageRecord = &record
				j.UsageSyncPending = s.usage != nil
			}
		}
		if j.UsageSyncPending && s.canvasUsageConfirmed(owner, j.UsageRecord) {
			j.UsageSyncPending = false
		}
	}
	if err := s.writeCanvasState(ctx, owner, state); err != nil {
		return err
	}
	for _, j := range state.Jobs {
		stamps[j.ID] = canvasAuditStamp(j)
	}
	s.enqueueCanvasUsage(owner, state)
	return nil
}
