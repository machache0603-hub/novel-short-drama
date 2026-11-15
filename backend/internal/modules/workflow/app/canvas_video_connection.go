package app

import (
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func canvasConnectionState(d domain.CanvasVideoDevice) string {
	switch d.State {
	case "", "active":
		return "active"
	case "revoked":
		return "revoked"
	default:
		return "paused"
	}
}

func canvasConnectionAccepts(state domain.CanvasVideoState, id string) bool {
	return slices.ContainsFunc(state.Devices, func(d domain.CanvasVideoDevice) bool {
		return d.ID == id && canvasConnectionState(d) == "active"
	})
}

// Control actions span task publication under several workflow locks. Keep
// explicit start/stop/disconnect actions serialized for this device until the
// whole transition finishes; canvasMu still fences claims and write permits.
func (s *service) lockCanvasConnection(owner int64, device string) func() {
	return s.persistence.Lock(fmt.Sprintf("canvas-connection-control:%d:%s", owner, device))
}

func canvasConnectionTitle(value string) string {
	runes := []rune(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, value))
	if len(runes) > 160 {
		runes = runes[:160]
	}
	return string(runes)
}

func canvasConnectionSnapshot(state domain.CanvasVideoState, device string) domain.CanvasConnectionStatus {
	value := domain.CanvasConnectionStatus{DeviceID: device, State: "revoked", PendingJobs: []domain.CanvasConnectionJob{}}
	for _, d := range state.Devices {
		if d.ID == device {
			value.State = canvasConnectionState(d)
			break
		}
	}
	for _, j := range state.Jobs {
		if j.DeviceID != device {
			continue
		}
		if !canvasReclaimable(j) {
			value.UnsettledJobCount++
		}
		if !canvasPending(j) {
			continue
		}
		value.PendingJobCount++
		if len(value.PendingJobs) < 100 {
			value.PendingJobs = append(value.PendingJobs, domain.CanvasConnectionJob{ID: j.ID, Attempt: j.Attempt, Title: canvasConnectionTitle(j.Title), Phase: j.Phase, Submission: j.Submission})
		}
	}
	value.CanForget = value.State != "active" && value.PendingJobCount == 0 && value.UnsettledJobCount == 0
	return value
}

// The tombstone credential can only inspect/stop this connection. Normal worker
// authentication rejects revoked devices, so it cannot regain generation rights.
// Caller holds canvasMu.
func (s *service) canvasControlAuth(ctx context.Context, token string) (int64, string, domain.CanvasVideoState, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 4 || parts[0] != "cv" || s.canvasVideos == nil {
		return 0, "", domain.CanvasVideoState{}, ErrUnauthorized
	}
	owner, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || owner <= 0 {
		return 0, "", domain.CanvasVideoState{}, ErrUnauthorized
	}
	state, err := s.loadCanvasState(ctx, owner)
	if err != nil {
		return 0, "", state, err
	}
	for _, d := range state.Devices {
		if d.ID == parts[2] && browserSame(d.TokenHash, browserHash(token)) {
			return owner, d.ID, state, nil
		}
	}
	return 0, "", state, ErrUnauthorized
}

func (s *service) CanvasVideoConnection(ctx context.Context, token string) (domain.CanvasConnectionStatus, error) {
	canvasMu := s.canvasTokenMutex(ctx, token)
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	owner, device, state, err := s.canvasControlAuth(ctx, token)
	if err != nil {
		return domain.CanvasConnectionStatus{}, err
	}
	for _, d := range state.Devices {
		if d.ID == device && canvasConnectionState(d) != "revoked" {
			s.touchCanvasDevice(owner, device, &state)
			break
		}
	}
	return canvasConnectionSnapshot(state, device), nil
}

func (s *service) StartCanvasVideoConnection(ctx context.Context, token string) (domain.CanvasConnectionStatus, error) {
	canvasMu := s.canvasTokenMutex(ctx, token)
	if ctxutil.IsReadOnly(ctx) {
		return domain.CanvasConnectionStatus{}, ErrUnauthorized
	}
	s.lockCanvasTimed(ctx, canvasMu)
	owner, device, _, err := s.canvasControlAuth(ctx, token)
	canvasMu.Unlock()
	if err != nil {
		return domain.CanvasConnectionStatus{}, err
	}
	unlock := s.lockCanvasConnection(owner, device)
	defer unlock()
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	_, _, state, err := s.canvasControlAuth(ctx, token)
	if err != nil {
		return domain.CanvasConnectionStatus{}, err
	}
	for i, d := range state.Devices {
		if d.ID != device {
			continue
		}
		if canvasConnectionState(d) == "revoked" {
			return domain.CanvasConnectionStatus{}, ErrUnauthorized
		}
		if canvasConnectionState(d) != "active" {
			state.Devices[i].State = "active"
			if err = s.saveCanvasState(ctx, owner, state); err != nil {
				return domain.CanvasConnectionStatus{}, err
			}
		}
		return canvasConnectionSnapshot(state, device), nil
	}
	return domain.CanvasConnectionStatus{}, ErrUnauthorized
}

func (s *service) StopCanvasVideoConnection(ctx context.Context, token string) (domain.CanvasConnectionStatus, error) {
	canvasMu := s.canvasTokenMutex(ctx, token)
	if ctxutil.IsReadOnly(ctx) {
		return domain.CanvasConnectionStatus{}, ErrUnauthorized
	}
	s.lockCanvasTimed(ctx, canvasMu)
	owner, device, _, err := s.canvasControlAuth(ctx, token)
	canvasMu.Unlock()
	if err != nil {
		return domain.CanvasConnectionStatus{}, err
	}
	return s.stopCanvasConnection(ctx, owner, device, false)
}

func (s *service) DisconnectCanvasVideoConnection(ctx context.Context, token string) (domain.CanvasConnectionStatus, error) {
	canvasMu := s.canvasTokenMutex(ctx, token)
	if ctxutil.IsReadOnly(ctx) {
		return domain.CanvasConnectionStatus{}, ErrUnauthorized
	}
	s.lockCanvasTimed(ctx, canvasMu)
	owner, device, _, err := s.canvasControlAuth(ctx, token)
	canvasMu.Unlock()
	if err != nil {
		return domain.CanvasConnectionStatus{}, err
	}
	return s.stopCanvasConnection(ctx, owner, device, true)
}

func canvasDisconnectError(value domain.CanvasConnectionStatus) error {
	names := []string{}
	for _, j := range value.PendingJobs {
		name := j.Title
		if name == "" {
			name = j.ID
		}
		names = append(names, "「"+name+"」")
		if len(names) == 3 {
			break
		}
	}
	return canvasError(fmt.Sprintf("任务%s等 %d 项尚未结束，请先停止这些任务，或选择“停止关联任务并解除连接”", strings.Join(names, "、"), value.PendingJobCount))
}

func (s *service) DisconnectCanvasVideo(ctx context.Context, device string, stopTasks bool) (domain.CanvasConnectionStatus, error) {
	canvasMu := s.canvasUserMutex(ctx)
	u, err := workflowUser(ctx)
	if err != nil {
		return domain.CanvasConnectionStatus{}, err
	}
	if ctxutil.IsReadOnly(ctx) || s.canvasVideos == nil {
		return domain.CanvasConnectionStatus{}, ErrUnauthorized
	}
	if stopTasks {
		return s.stopCanvasConnection(ctx, u.ID, device, true)
	}
	unlock := s.lockCanvasConnection(u.ID, device)
	defer unlock()
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	state, err := s.loadCanvasState(ctx, u.ID)
	if err != nil {
		return domain.CanvasConnectionStatus{}, err
	}
	index := slices.IndexFunc(state.Devices, func(d domain.CanvasVideoDevice) bool { return d.ID == device })
	if index < 0 {
		return domain.CanvasConnectionStatus{}, ErrNotFound
	}
	value := canvasConnectionSnapshot(state, device)
	if value.PendingJobCount > 0 {
		return value, canvasDisconnectError(value)
	}
	if value.State != "revoked" {
		state.Devices[index].State = "revoked"
		if err = s.saveCanvasState(ctx, u.ID, state); err != nil {
			return domain.CanvasConnectionStatus{}, err
		}
	}
	return canvasConnectionSnapshot(state, device), nil
}

// First fence and stop every task atomically against claims/permits. Publishing
// then follows the established workflow->canvas lock order. A crash can leave a
// stopped unpublished task, never a newly permitted generation; retry finishes it.
func (s *service) stopCanvasConnection(ctx context.Context, owner int64, device string, revoke bool) (domain.CanvasConnectionStatus, error) {
	canvasMu := &s.canvasAccount(owner).mu
	ctx = ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: owner})
	unlockControl := s.lockCanvasConnection(owner, device)
	defer unlockControl()
	s.lockCanvasTimed(ctx, canvasMu)
	state, err := s.loadCanvasState(ctx, owner)
	if err != nil {
		canvasMu.Unlock()
		return domain.CanvasConnectionStatus{}, err
	}
	index := slices.IndexFunc(state.Devices, func(d domain.CanvasVideoDevice) bool { return d.ID == device })
	if index < 0 {
		canvasMu.Unlock()
		return domain.CanvasConnectionStatus{}, ErrNotFound
	}
	if canvasConnectionState(state.Devices[index]) == "revoked" {
		value := canvasConnectionSnapshot(state, device)
		canvasMu.Unlock()
		return value, nil
	}
	state.Devices[index].State = "paused"
	workflows := map[string]bool{}
	for i := range state.Jobs {
		j := &state.Jobs[i]
		if j.DeviceID != device {
			continue
		}
		markCanvasJobStopped(&state, j)
		if canvasPending(*j) {
			workflows[j.WorkflowID] = true
		}
	}
	err = s.saveCanvasState(ctx, owner, state)
	canvasMu.Unlock()
	if err != nil {
		return domain.CanvasConnectionStatus{}, err
	}
	for workflowID := range workflows {
		unlock := s.lockWorkflow(ctx, workflowID)
		s.lockCanvasTimed(ctx, canvasMu)
		latest, loadErr := s.loadCanvasState(ctx, owner)
		if loadErr == nil {
			for i := range latest.Jobs {
				j := &latest.Jobs[i]
				if j.DeviceID == device && j.WorkflowID == workflowID && canvasTerminal(*j) && !j.Published {
					if loadErr = s.publishCanvasVideo(ctx, j); loadErr != nil {
						break
					}
				}
			}
			if saveErr := s.saveCanvasState(ctx, owner, latest); loadErr == nil {
				loadErr = saveErr
			}
		}
		canvasMu.Unlock()
		unlock()
		if loadErr != nil {
			return domain.CanvasConnectionStatus{}, loadErr
		}
	}
	s.lockCanvasTimed(ctx, canvasMu)
	defer canvasMu.Unlock()
	state, err = s.loadCanvasState(ctx, owner)
	if err != nil {
		return domain.CanvasConnectionStatus{}, err
	}
	index = slices.IndexFunc(state.Devices, func(d domain.CanvasVideoDevice) bool { return d.ID == device })
	if index < 0 {
		return domain.CanvasConnectionStatus{}, ErrNotFound
	}
	value := canvasConnectionSnapshot(state, device)
	if revoke {
		if value.PendingJobCount > 0 {
			return value, canvasDisconnectError(value)
		}
		state.Devices[index].State = "revoked"
		if err = s.saveCanvasState(ctx, owner, state); err != nil {
			return domain.CanvasConnectionStatus{}, err
		}
	}
	return canvasConnectionSnapshot(state, device), nil
}

func markCanvasJobStopped(state *domain.CanvasVideoState, j *domain.CanvasVideoJob) {
	if canvasTerminal(*j) {
		return
	}
	j.Phase = "stopped"
	if canvasRetryUnsubmitted(*j) {
		if index := canvasSessionIndex(*state, j.DeviceID, j.SessionID); index >= 0 {
			state.Sessions[index].RetryHoldUntil = time.Now()
			state.Sessions[index].RetryJobID = ""
			state.Sessions[index].Retired = true
		}
	}
	j.Revision++
	j.Run.Status, j.Run.FinishedAt = "stopped", nowStr()
	if j.Run.States == nil {
		j.Run.States = map[string]NodeRunDTO{}
	}
	st := j.Run.States[j.NodeID]
	st.Status, st.Error, st.Queue, st.VideoProgress = "idle", "", nil, nil
	j.Run.States[j.NodeID] = st
	j.Run.Logs = append(j.Run.Logs, LogEntry{Time: time.Now().Format("15:04:05"), Level: "info", Message: "已结束本站等待；远端已提交的生成不会因此撤回"})
}
