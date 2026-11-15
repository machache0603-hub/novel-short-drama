package app

import (
	"context"
	"regexp"
	"slices"
	"time"

	"backend/internal/modules/workflow/domain"
)

var canvasWorkerID = regexp.MustCompile(`^[A-Za-z0-9_-]{16,80}$`)
var canvasRecoveryJobID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

type canvasClaimSessionKey struct{}

// HTTP 回执直接使用同一鉴权、同一账号锁内的会话快照，不再另外全量读取一次。
func (s *service) ClaimCanvasVideoNextWithSession(ctx context.Context, token string, req domain.CanvasVideoClaim) (domain.CanvasVideoClaimResult, error) {
	var session domain.CanvasVideoSession
	job, err := s.ClaimCanvasVideoNext(context.WithValue(ctx, canvasClaimSessionKey{}, &session), token, req)
	return domain.CanvasVideoClaimResult{Job: job, Session: session}, err
}

func canvasSessionIndex(state domain.CanvasVideoState, device, session string) int {
	return slices.IndexFunc(state.Sessions, func(s domain.CanvasVideoSession) bool { return s.ID == session && s.DeviceID == device })
}

func canvasWorkerMatches(ctx context.Context, j domain.CanvasVideoJob) bool {
	if j.SessionID == "" {
		return true
	}
	w := domain.CanvasWorker(ctx)
	return w.SessionID == j.SessionID && w.WorkerID == j.WorkerID
}

func canvasReclaimable(j domain.CanvasVideoJob) bool {
	if !canvasTerminal(j) || !j.Published || (j.Submission == "intent" || j.Submission == "unknown") && !canvasRetryUnsubmitted(j) || j.ResultWriteIntent && j.ResultAssetID == "" {
		return false
	}
	if j.WriteGrants["exec_intent"] && j.Phase == "stopped" && j.Submission != "rejected" {
		return false
	}
	if cp := j.Checkpoint; cp != nil {
		if cp.Stage == "create_intent" && j.WriteGrants["create_intent"] || cp.Stage == "node_intent" && j.WriteGrants["node_intent"] {
			// 对应写入的明确业务拒绝可回收；无回执的同阶段失败仍按未知保留。
			d := j.Diagnostic
			if j.Phase != "failed" || j.Reason != "generation_failed" || d == nil || d.HTTPStatus == nil || *d.HTTPStatus < 200 || *d.HTTPStatus >= 300 || d.BusinessCode == nil || *d.BusinessCode == 0 {
				return false
			}
		}
		for _, ref := range cp.References {
			if ref.Phase == "intent" && j.WriteGrants["reference:"+ref.AssetID] || ref.Phase == "register_intent" && j.WriteGrants["register:"+ref.AssetID] {
				return false
			}
		}
	}
	return true
}

func (s *service) CanvasVideoSessionStatus(ctx context.Context, token, session string) (domain.CanvasVideoSession, error) {
	canvasMu := s.canvasTokenMutex(ctx, token)
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	_, device, state, err := s.canvasAuth(ctx, token)
	if err != nil {
		return domain.CanvasVideoSession{}, err
	}
	index := canvasSessionIndex(state, device, session)
	if index < 0 {
		return domain.CanvasVideoSession{}, ErrNotFound
	}
	return state.Sessions[index], nil
}

// 旧客户端固定原分区；多配置执行器只使用已持久登记的独立会话。
// 相同 requestId 重放返回同一任务；失联任务只能在原会话租约过期后接管。
func (s *service) ClaimCanvasVideoNext(ctx context.Context, token string, req domain.CanvasVideoClaim) (*domain.CanvasVideoWork, error) {
	ctx, finishTiming := s.traceCanvasRequest(ctx, "claim_next")
	defer finishTiming()
	canvasMu := s.canvasTokenMutex(ctx, token)
	if !canvasWorkerID.MatchString(req.RequestID) || !canvasWorkerID.MatchString(req.WorkerID) || !canvasWorkerID.MatchString(req.SessionID) || len(req.Active) > 2 || len(req.RecoverJobIDs) > 100 || slices.ContainsFunc(req.RecoverJobIDs, func(id string) bool { return !canvasRecoveryJobID.MatchString(id) }) {
		return nil, canvasError("工作器领取身份无效")
	}
	worker := domain.CanvasWorker(ctx)
	if worker.SessionID != req.SessionID || worker.WorkerID != req.WorkerID {
		return nil, ErrUnauthorized
	}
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
	metadataChanged := false
	for i := range state.Devices {
		if state.Devices[i].ID == device {
			old := state.Devices[i]
			if state.Devices[i].SchedulerVersion < 1 {
				state.Devices[i].SchedulerVersion = 1
			}
			state.Devices[i].ReferencesVersion = domain.CanvasClient(ctx).ReferencesVersion
			state.Devices[i].RetryVersion = domain.CanvasClient(ctx).RetryVersion
			if version := domain.CanvasClient(ctx).Version; validCanvasClientVersion(version) {
				state.Devices[i].Version = version
			}
			metadataChanged = old.Version != state.Devices[i].Version || old.ReferencesVersion != state.Devices[i].ReferencesVersion || old.RetryVersion != state.Devices[i].RetryVersion || old.SchedulerVersion != state.Devices[i].SchedulerVersion
		}
	}
	index := canvasSessionIndex(state, device, req.SessionID)
	if index < 0 {
		// 每个连接固定一个真实存储会话；更换逻辑编号不能重置两次预算。
		if slices.ContainsFunc(state.Sessions, func(s domain.CanvasVideoSession) bool { return s.DeviceID == device && s.ProfileSequence == 0 }) || slices.ContainsFunc(state.Sessions, func(p domain.CanvasVideoSession) bool { return p.DeviceID == device }) && !req.RecoverOnly {
			return nil, canvasError("此连接已绑定原会话，不能通过更换编号重置提交名额")
		}
		state.Sessions = append(state.Sessions, domain.CanvasVideoSession{ID: req.SessionID, DeviceID: device})
		index = len(state.Sessions) - 1
		metadataChanged = true
	}
	if state.Sessions[index].Cleaning || state.Sessions[index].Closed {
		return nil, canvasError("该本地配置已进入清理，不能继续领取")
	}
	if response, ok := ctx.Value(canvasClaimSessionKey{}).(*domain.CanvasVideoSession); ok {
		defer func() { *response = state.Sessions[index] }()
	}
	now := time.Now()
	inflight, reserved := 0, 0
	for i := range state.Jobs {
		j := &state.Jobs[i]
		if j.DeviceID != device || j.SessionID != req.SessionID {
			continue
		}
		if j.ClaimID == req.RequestID || slices.ContainsFunc(j.ClaimHistory, func(receipt domain.CanvasVideoClaimReceipt) bool { return receipt.ID == req.RequestID }) {
			if j.WorkerID != req.WorkerID || slices.ContainsFunc(j.ClaimHistory, func(receipt domain.CanvasVideoClaimReceipt) bool {
				return receipt.ID == req.RequestID && receipt.WorkerID != req.WorkerID
			}) {
				return nil, ErrUnauthorized
			}
			if !canvasTerminal(*j) {
				j.LeaseUntil = now.Add(2 * time.Minute)
				metadataChanged = true
			}
			if metadataChanged {
				return canvasWork(*j), s.saveCanvasState(ctx, owner, state)
			}
			return canvasWork(*j), nil
		}
		if canvasTerminal(*j) {
			continue
		}
		if !j.WriteGrants["exec_intent"] {
			reserved++
		}
		if j.LeaseUntil.After(now) && j.Phase != "attention" && j.Phase != "review" {
			inflight++
		}
	}
	for i := range state.Jobs {
		j := &state.Jobs[i]
		if j.DeviceID != device || j.Paused || canvasTerminal(*j) || slices.Contains(req.Active, j.ID) || j.Phase == "attention" || j.Phase == "review" {
			continue
		}
		if j.RetrySource != nil && domain.CanvasClient(ctx).RetryVersion != 1 {
			continue
		}
		if canvasNeedsReferences(*j) && !domain.CanvasReferencesCapable(ctx) {
			continue
		}
		if j.SessionID != "" {
			if j.SessionID != req.SessionID || j.LeaseUntil.After(now) && j.WorkerID != req.WorkerID {
				continue
			}
		} else {
			// A retained original profile is reserved for its explicit retry only.
			if !state.Sessions[index].RetryHoldUntil.IsZero() {
				continue
			}
			if req.RecoverOnly && !slices.Contains(req.RecoverJobIDs, j.ID) {
				continue
			}
			if state.Sessions[index].ProfileSequence > 0 && (j.Checkpoint != nil || len(j.WriteGrants) > 0) {
				continue
			}
			if !j.WriteGrants["exec_intent"] && (inflight >= 2 || state.Sessions[index].Retired || state.Sessions[index].Attempts+reserved >= 2) {
				continue
			}
			j.SessionID = req.SessionID
			j.DeviceID = device
			// 旧任务首次绑定保留已授予的提交，保守补记使用次数。
			if j.WriteGrants["exec_intent"] {
				state.Sessions[index].Attempts++
				state.Sessions[index].Retired = state.Sessions[index].Attempts >= 2
			}
		}
		if j.ClaimID != "" && j.ClaimID != req.RequestID {
			if len(j.ClaimHistory) >= 64 {
				return nil, canvasError("原任务领取记录较多，请先核对原任务")
			}
			j.ClaimHistory = append(j.ClaimHistory, domain.CanvasVideoClaimReceipt{ID: j.ClaimID, WorkerID: j.WorkerID})
		}
		j.WorkerID, j.ClaimID, j.LeaseUntil = req.WorkerID, req.RequestID, now.Add(2*time.Minute)
		if j.Phase == "queued" {
			if j.RetrySource != nil && j.Checkpoint != nil && j.Checkpoint.Stage == "node_ready" && j.Checkpoint.RequestID == "" && len(j.WriteGrants) == 0 {
				// Queueing does not consume the execution window. Establish it
				// once at first claim, before any worker receives the checkpoint.
				j.Checkpoint.DeadlineAt = now.Add(20 * time.Minute).UnixMilli()
			}
			j.Phase = "preparing"
		}
		j.Revision++
		if err := s.saveCanvasState(ctx, owner, state); err != nil {
			return nil, err
		}
		return canvasWork(*j), nil
	}
	if metadataChanged {
		return nil, s.saveCanvasState(ctx, owner, state)
	}
	return nil, nil
}
