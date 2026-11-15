package app

import (
	"context"
	"slices"
	"time"

	"backend/internal/modules/workflow/domain"
)

// 这里只登记本地浏览器配置及任务归属，不接收 Cookie 或指纹内容。
func (s *service) CanvasVideoProfiles(ctx context.Context, token string) (domain.CanvasVideoProfilePool, error) {
	canvasMu := s.canvasTokenMutex(ctx, token)
	canvasMu.Lock()
	defer canvasMu.Unlock()
	owner, device, state, err := s.canvasAuthState(ctx, token)
	if err != nil {
		return domain.CanvasVideoProfilePool{}, err
	}
	result := domain.CanvasVideoProfilePool{Sessions: []domain.CanvasVideoSession{}}
	changed := false
	for i, profile := range state.Sessions {
		if profile.DeviceID == device && !profile.Closed && !profile.Retired && !profile.RetryHoldUntil.IsZero() && !profile.RetryHoldUntil.After(time.Now()) && !slices.ContainsFunc(state.Jobs, func(j domain.CanvasVideoJob) bool {
			return j.SessionID == profile.ID && j.DeviceID == device && !canvasReclaimable(j)
		}) {
			state.Sessions[i].Retired = true
			changed = true
		}
	}
	s.touchCanvasDevice(owner, device, &state)
	for i, d := range state.Devices {
		if d.ID == device {
			result.Sequence = d.ProfileSequence
			if d.SchedulerVersion < 2 || d.RetryVersion != domain.CanvasClient(ctx).RetryVersion || validCanvasClientVersion(domain.CanvasClient(ctx).Version) && d.Version != domain.CanvasClient(ctx).Version {
				s.touchCanvasDevice(owner, device, &state)
				state.Devices[i].SchedulerVersion = 2
				if version := domain.CanvasClient(ctx).Version; validCanvasClientVersion(version) {
					state.Devices[i].Version = version
				}
				state.Devices[i].ReferencesVersion = domain.CanvasClient(ctx).ReferencesVersion
				state.Devices[i].RetryVersion = domain.CanvasClient(ctx).RetryVersion
				changed = true
			}
		}
	}
	if changed {
		if err := s.saveCanvasState(ctx, owner, state); err != nil {
			return domain.CanvasVideoProfilePool{}, err
		}
	}
	for _, p := range state.Sessions {
		if p.DeviceID == device && p.ProfileSequence > 0 {
			result.Sessions = append(result.Sessions, p)
		}
	}
	return result, nil
}

func (s *service) AcquireCanvasVideoProfile(ctx context.Context, token string, req domain.CanvasVideoProfileRequest) (*domain.CanvasVideoSession, error) {
	canvasMu := s.canvasTokenMutex(ctx, token)
	if !canvasWorkerID.MatchString(req.RequestID) || req.Sequence == 0 || req.Capacity < 1 || req.Capacity > 16 {
		return nil, canvasError("本地配置申请无效")
	}
	var reconcileErr error
	ctx, reconcileErr = s.reconcileCanvasDevice(ctx, token)
	if reconcileErr != nil {
		return nil, reconcileErr
	}
	canvasMu.Lock()
	defer canvasMu.Unlock()
	owner, device, state, err := s.canvasAuth(ctx, token)
	if err != nil {
		return nil, err
	}
	if !canvasConnectionAccepts(state, device) {
		return nil, canvasError("该连接已暂停领取，请在辅助程序显式开始领取")
	}
	di := slices.IndexFunc(state.Devices, func(d domain.CanvasVideoDevice) bool { return d.ID == device })
	if di < 0 {
		return nil, ErrUnauthorized
	}
	active := 0
	for _, profile := range state.Sessions {
		if profile.DeviceID != device || profile.ProfileSequence == 0 {
			continue
		}
		if profile.CreateRequestID == req.RequestID {
			if profile.ProfileSequence != req.Sequence {
				return nil, canvasError("原本地配置申请内容不一致")
			}
			return &profile, nil
		}
		if !profile.Closed && (profile.RetryHoldUntil.IsZero() || profile.RetryJobID != "") {
			active++
		}
	}
	if req.Sequence != state.Devices[di].ProfileSequence+1 {
		return nil, canvasError("本地配置申请序号已失效，请核对原申请")
	}
	if active >= req.Capacity {
		return nil, nil
	}
	queued := slices.ContainsFunc(state.Jobs, func(j domain.CanvasVideoJob) bool {
		return j.DeviceID == device && j.SessionID == "" && !j.Paused && !canvasTerminal(j) && j.Phase != "attention" && j.Phase != "review" && j.Checkpoint == nil && len(j.WriteGrants) == 0
	})
	if !queued {
		return nil, nil
	}
	profile := domain.CanvasVideoSession{ID: "profile_" + randHex(16), DeviceID: device, ProfileSequence: req.Sequence, CreateRequestID: req.RequestID}
	state.Sessions = append(state.Sessions, profile)
	state.Devices[di].ProfileSequence = req.Sequence
	state.Devices[di].SchedulerVersion = 2
	if version := domain.CanvasClient(ctx).Version; validCanvasClientVersion(version) {
		state.Devices[di].Version = version
	}
	state.Devices[di].ReferencesVersion = domain.CanvasClient(ctx).ReferencesVersion
	state.Devices[di].RetryVersion = domain.CanvasClient(ctx).RetryVersion
	// 已清理且没有任何保留任务引用的旧登记可裁剪；单调序号防止重放旧申请。
	if req.Sequence > 128 {
		state.Sessions = slices.DeleteFunc(state.Sessions, func(p domain.CanvasVideoSession) bool {
			return p.DeviceID == device && p.Closed && p.ProfileSequence > 0 && p.ProfileSequence < req.Sequence-128 && !slices.ContainsFunc(state.Jobs, func(j domain.CanvasVideoJob) bool { return j.SessionID == p.ID })
		})
	}
	if err := s.saveCanvasState(ctx, owner, state); err != nil {
		return nil, err
	}
	return &profile, nil
}

func (s *service) CleanupCanvasVideoProfile(ctx context.Context, token, id string, confirm bool) (map[string]any, error) {
	canvasMu := s.canvasTokenMutex(ctx, token)
	if !canvasWorkerID.MatchString(id) {
		return nil, canvasError("本地配置身份无效")
	}
	canvasMu.Lock()
	defer canvasMu.Unlock()
	owner, device, state, err := s.canvasAuth(ctx, token)
	if err != nil {
		return nil, err
	}
	index := canvasSessionIndex(state, device, id)
	if index < 0 || state.Sessions[index].ProfileSequence == 0 {
		return nil, ErrNotFound
	}
	profile := &state.Sessions[index]
	result := map[string]any{"sessionId": id, "allowed": false, "closed": profile.Closed}
	if profile.Closed {
		result["allowed"] = true
		return result, nil
	}
	if !profile.RetryHoldUntil.IsZero() && profile.RetryHoldUntil.After(time.Now()) {
		return result, nil
	}
	if !profile.Retired && profile.RetryHoldUntil.IsZero() {
		return result, nil
	}
	for _, job := range state.Jobs {
		if job.DeviceID == device && job.SessionID == id && !canvasReclaimable(job) {
			return result, nil
		}
	}
	if confirm && !profile.Cleaning {
		return nil, canvasError("本地配置尚未取得清理许可")
	}
	profile.Cleaning = true
	profile.Retired = true
	if confirm {
		profile.Closed = true
		profile.Cleaning = false
	}
	if err := s.saveCanvasState(ctx, owner, state); err != nil {
		return nil, err
	}
	result["allowed"], result["closed"] = true, profile.Closed
	return result, nil
}
