package app

import (
	"context"
	"slices"
	"time"

	"backend/internal/modules/workflow/domain"
)

// 一次读取同账号、同画布的原批次，避免每个节点小操作都读取整份历史。
func (s *service) BrowserBatchSnapshot(ctx context.Context, token, id string) (domain.BrowserBatchSnapshot, error) {
	out := domain.BrowserBatchSnapshot{Jobs: []domain.BrowserVideoJob{}}
	ctx, wf, err := s.browserJobContext(ctx, token, id)
	if err != nil {
		return out, err
	}
	unlock := s.lockWorkflow(ctx, wf)
	defer unlock()
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		return out, err
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	owner, device, state, err := s.browserAuth(ctx, token)
	if err != nil {
		return out, err
	}
	i := browserJobIndex(state, id, device)
	if i < 0 || !validPoolAttempt(ctx, state.Jobs[i]) {
		return out, ErrRunNotFound
	}
	anchor := state.Jobs[i]
	if anchor.Batch == nil || !anchor.Batch.SubmitAll || !domain.BrowserBatchAllCapable(ctx) {
		return out, batchGateError()
	}
	out.PrepareLimit, err = s.wholePreparationLimit(ctx, owner, state)
	if err != nil {
		return out, err
	}
	running := batchOwnsJob(f, anchor) && f.VideoBatch.Batch.Status == "running"
	now, changed := time.Now().Unix(), false
	for n := range state.Jobs {
		j := &state.Jobs[n]
		if !browserBatchSame(anchor, *j) || j.DeviceID != device {
			continue
		}
		if running && batchPreparationEligible(*j) && j.Batch.PrepareUntil > now && j.Batch.PrepareUntil < now+60 {
			j.Batch.PrepareUntil = now + browserPrepareLeaseSeconds
			changed = true
		}
		v := browserWorkerJob(*j, state, device)
		if !running || v.Batch.Command == "prepare" && v.Batch.PrepareUntil <= now {
			v.Batch.Command = "wait"
		}
		out.Jobs = append(out.Jobs, *v)
	}
	if changed {
		err = s.saveBrowserState(ctx, owner, state)
	}
	return out, err
}

// 整组发送许可一次落盘；其中任何一项失效都不放行任何节点。
// 同一许可重放仅返回原受理事实，不再次授权页面提交。
func (s *service) SubmitBrowserBatch(ctx context.Context, token, id string, req domain.BrowserBatchSubmitRequest) (domain.BrowserBatchSubmitReceipt, error) {
	out := domain.BrowserBatchSubmitReceipt{}
	if !domain.BrowserBatchAllCapable(ctx) || !batchIDPattern.MatchString(req.Permit) || len(req.Entries) == 0 || len(req.Entries) > 100 {
		return out, batchGateError()
	}
	ctx, wf, err := s.browserJobContext(ctx, token, id)
	if err != nil {
		return out, err
	}
	unlock := s.lockWorkflow(ctx, wf)
	defer unlock()
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		return out, err
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	owner, device, state, err := s.browserAuth(ctx, token)
	if err != nil {
		return out, err
	}
	i := browserJobIndex(state, id, device)
	if i < 0 || !validPoolAttempt(ctx, state.Jobs[i]) {
		return out, ErrRunNotFound
	}
	anchor := state.Jobs[i]
	if anchor.Batch == nil || !anchor.Batch.SubmitAll {
		return out, batchGateError()
	}
	if anchor.Batch.SubmitPermit == req.Permit {
		return out, nil
	}
	if !batchOwnsJob(f, anchor) || f.VideoBatch.Batch.Status != "running" {
		return out, batchGateError()
	}
	peers := batchSubmitPeers(state, anchor, device)
	// 不接受从整组名单截取的子集，包括已暂停但尚未取消的项。
	for _, item := range f.VideoBatch.Batch.Items {
		if item.Status == "cancelled" || item.StopRequested {
			continue
		}
		k := browserJobIndex(state, item.RunID, "")
		if k < 0 {
			return out, batchGateError()
		}
		other := state.Jobs[k]
		if other.DeviceID == device && !other.SubmissionStarted && !slices.Contains(peers, other.ID) {
			return out, batchGateError()
		}
	}
	if len(peers) != len(req.Entries) || !slices.Contains(peers, id) {
		return out, batchGateError()
	}
	indices := []int{}
	seen := map[string]bool{}
	canvas := ""
	for _, entry := range req.Entries {
		k := browserJobIndex(state, entry.ID, device)
		if k < 0 || seen[entry.ID] || !slices.Contains(peers, entry.ID) {
			return out, batchGateError()
		}
		j := state.Jobs[k]
		if j.Attempt != entry.Attempt || j.SubmissionStarted || j.Phase != "preparing" || !validBrowserTarget(j.Target) || j.Target.NodeID != entry.NodeID {
			return out, batchGateError()
		}
		if canvas != "" && canvas != j.Target.CanvasURL {
			return out, batchGateError()
		}
		canvas = j.Target.CanvasURL
		event := domain.BrowserVideoEvent{Phase: "submitting", SessionURL: canvas, Target: j.Target}
		if err = s.validateBrowserBatchEvent(ctx, f, state, j, event); err != nil {
			return out, err
		}
		seen[entry.ID] = true
		indices = append(indices, k)
	}
	for _, k := range indices {
		j := &state.Jobs[k]
		j.SessionURL = canvas
		j.Batch.SubmitPermit = req.Permit
		j.Batch.PrepareUntil = 0
		markBrowserSubmitting(&state, j, device)
		j.Phase = "submitting"
		j.ErrorCode = ""
		j.Preparation = nil
		j.Revision++
		st := j.Run.States[j.NodeID]
		st.Error = ""
		st.VideoProgress = browserVideoProgress("submitting", nil)
		j.Run.States[j.NodeID] = st
	}
	if err = s.saveBrowserState(ctx, owner, state); err != nil {
		return out, err
	}
	out.Dispatch = true
	return out, nil
}

func markBrowserSubmitting(state *domain.BrowserVideoState, j *domain.BrowserVideoJob, device string) {
	if j.Pool && !j.SubmissionStarted {
		for k := range state.Devices {
			if state.Devices[k].ID == device && state.Devices[k].Pool != nil {
				a := state.Devices[k].Pool
				day, _ := poolCalendar(time.Now())
				if a.Day != day {
					a.Day, a.Submitted = day, 0
				}
				a.Submitted++
				j.QuotaDay = day
			}
		}
	}
	j.SubmissionStarted = true
}
