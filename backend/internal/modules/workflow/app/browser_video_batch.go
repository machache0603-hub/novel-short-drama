package app

import (
	"context"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
)

func batchGateError() error {
	return errs.InvalidParam(60045, "整批任务尚未就绪或已暂停，请继续原批次")
}

func browserBatchSame(a, b domain.BrowserVideoJob) bool {
	return a.Batch != nil && b.Batch != nil && a.Batch.ID == b.Batch.ID && a.WorkflowID == b.WorkflowID && a.OwnerID == b.OwnerID
}

// 两个型号共享账号额度；整批准备不能等到发送后才释放名额，否则会相互等待。
func preparedPoolHasCapacity(state domain.BrowserVideoState, demand map[string]int, now time.Time) bool {
	total, standard, fast := 0, 0, 0
	for _, d := range state.Devices {
		a := d.Pool
		if a == nil || !a.Enabled || d.Revoked || !hostedSessionUsable(d, now) || poolBlocked(*a, now) {
			continue
		}
		available := max(0, a.DailyLimit-poolSubmitted(*a, now)-poolReserved(state, d.ID))
		hasStandard, hasFast := slices.Contains(a.Models, "seedance-2.0"), slices.Contains(a.Models, "seedance-2.0-fast")
		if hasStandard || hasFast {
			total += available
		}
		if hasStandard {
			standard += available
		}
		if hasFast {
			fast += available
		}
	}
	return demand["seedance-2.0"] <= standard && demand["seedance-2.0-fast"] <= fast && demand["seedance-2.0"]+demand["seedance-2.0-fast"] <= total
}

func batchPoolCandidate(state domain.BrowserVideoState, job domain.BrowserVideoJob, now time.Time, online bool) string {
	if state.Pool == nil || !state.Pool.Enabled || job.Billing == nil || !job.Billing.Ready {
		return ""
	}
	devices := slices.Clone(state.Devices)
	slices.SortStableFunc(devices, func(a, b domain.BrowserVideoDevice) int {
		if a.Pool != nil && b.Pool != nil && a.Pool.Priority != b.Pool.Priority {
			return a.Pool.Priority - b.Pool.Priority
		}
		return strings.Compare(a.ID, b.ID)
	})
	for _, d := range devices {
		a := d.Pool
		if a == nil || !a.Enabled || d.Revoked || !hostedSessionUsable(d, now) || poolBlocked(*a, now) || !slices.Contains(a.Models, job.Model) || now.Before(d.HostControlUntil) || now.Before(d.HostSwitchUntil) || online && !poolOnline(d, now) {
			continue
		}
		busy := slices.ContainsFunc(state.Jobs, func(j domain.BrowserVideoJob) bool {
			return j.DeviceID == d.ID && browserPending(j) && (!browserBatchSame(j, job) || j.Phase != "prepared" && j.Phase != "verified")
		})
		if !busy && poolSubmitted(*a, now)+poolReserved(state, d.ID) < a.DailyLimit {
			return d.ID
		}
	}
	return ""
}

func batchSubmitCapacity(state domain.BrowserVideoState, j domain.BrowserVideoJob) bool {
	if !j.Pool {
		return true
	}
	if state.Pool == nil || !state.Pool.Enabled {
		return false
	}
	count := 0
	for _, other := range state.Jobs {
		if other.SubmissionStarted && !browserTerminal(other) {
			count++
		}
	}
	return count < max(1, state.Pool.Concurrency)
}

// 普通任务保持原领取规则。批次只切换已经持久确认的节点，正在点击/回传时保持原任务。
func claimPreparedBrowser(ctx context.Context, state *domain.BrowserVideoState, owner int64, device string) (int, bool, error) {
	for _, j := range state.Jobs {
		if j.DeviceID == device && j.Batch == nil && !browserTerminal(j) && j.Phase != "queued" {
			return -1, false, nil
		}
	}
	selected, priority, oldest, found := -1, 100, int64(1<<63-1), false
	for i, j := range state.Jobs {
		if j.Batch == nil || browserTerminal(j) {
			continue
		}
		eligible := j.DeviceID == device
		if j.Phase == "queued" && owner == 0 {
			eligible = batchPoolCandidate(*state, j, time.Now(), true) == device
		}
		if !eligible {
			continue
		}
		found = true
		if !domain.BrowserBatchCapable(ctx) {
			return -1, true, browserError("整批准备需要豆包扩展 0.1.32 或更新版本，请更新扩展后继续原批次")
		}
		p := 100
		switch {
		case j.Phase == "submitting" || j.Phase == "downloading" || j.Phase == "saving":
			p = 0
		case j.Phase == "preparing" && j.Batch.Command != "wait" && (j.Batch.Command != "submit" || batchSubmitCapacity(*state, j)):
			p = 1
		case j.Phase == "queued" && j.Batch.Command == "prepare":
			p = 2
		case j.SubmissionStarted && slices.Contains([]string{"accepted", "generating", "attention"}, j.Phase):
			p = 3
		}
		if p < priority || p == priority && p < 100 && j.Batch.LastClaim < oldest {
			selected, priority, oldest = i, p, j.Batch.LastClaim
		}
	}
	if selected < 0 {
		return -1, found, nil
	}
	j := &state.Jobs[selected]
	if j.Phase == "queued" {
		if owner == 0 {
			j.DeviceID = device
			j.Attempt++
		}
		j.Phase = "preparing"
		if len(j.References) > 0 && len(j.PromptParts) > 0 {
			j.ReferenceMode = "canvas-v1"
		}
		st := j.Run.States[j.NodeID]
		st.Status = "running"
		st.VideoProgress = browserVideoProgress("preparing", nil)
		j.Run.States[j.NodeID] = st
		j.Revision++
	}
	j.Batch.LastClaim = time.Now().UnixNano()
	return selected, true, nil
}

func browserWorkerJob(j domain.BrowserVideoJob, state domain.BrowserVideoState, device string) *domain.BrowserVideoJob {
	j.Run = RunDTO{}
	j.UsageRecord = nil
	j.RetriedBy = ""
	for _, d := range state.Devices {
		if d.ID == device {
			cache := d.CanvasCache
			j.CanvasCache = &cache
			break
		}
	}
	if j.Batch != nil {
		batch := *j.Batch
		batch.SourceHash = ""
		batch.LastClaim = 0
		j.Batch = &batch
		// 本批该账号已有节点时固定其原画布，不能被连接缓存的后来变动带走。
		for _, other := range state.Jobs {
			if browserBatchSame(j, other) && other.DeviceID == device && validBrowserTarget(other.Target) {
				j.CanvasCache = &domain.BrowserVideoCanvasCache{URL: other.Target.CanvasURL}
				break
			}
		}
	}
	j.OwnerID, j.Billing = 0, nil
	return &j
}

func (s *service) BrowserVideoJob(ctx context.Context, token, id string) (*domain.BrowserVideoJob, error) {
	ctx, wf, err := s.browserJobContext(ctx, token, id)
	if err != nil {
		return nil, err
	}
	unlock := s.lockWorkflow(ctx, wf)
	defer unlock()
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		return nil, err
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	_, device, state, err := s.browserAuth(ctx, token)
	if err != nil {
		return nil, err
	}
	i := browserJobIndex(state, id, device)
	if i < 0 || !validPoolAttempt(ctx, state.Jobs[i]) {
		return nil, ErrRunNotFound
	}
	j := state.Jobs[i]
	if j.Batch != nil && !domain.BrowserBatchCapable(ctx) {
		return nil, batchGateError()
	}
	result := browserWorkerJob(j, state, device)
	if result.Batch != nil && (!batchOwnsJob(f, j) || f.VideoBatch.Batch.Status != "running") {
		result.Batch.Command = "wait"
	}
	return result, nil
}

// 工作流锁 -> 浏览器锁。客户端不能自行打开整批屏障，旧扩展也不能跳过准备阶段。
func (s *service) validateBrowserBatchEvent(ctx context.Context, f workflowFile, state domain.BrowserVideoState, j domain.BrowserVideoJob, event domain.BrowserVideoEvent) error {
	if j.Batch == nil {
		if event.Phase == "prepared" || event.Phase == "verified" {
			return batchGateError()
		}
		return nil
	}
	if !domain.BrowserBatchCapable(ctx) {
		return batchGateError()
	}
	if event.Target != nil {
		for _, other := range state.Jobs {
			if browserBatchSame(j, other) && other.DeviceID == j.DeviceID && validBrowserTarget(other.Target) && (other.Target.CanvasURL != event.Target.CanvasURL || other.ID != j.ID && other.Target.NodeID == event.Target.NodeID) {
				return browserError("本批任务必须保持原豆包画布和独立视频节点")
			}
		}
	}
	if !slices.Contains([]string{"prepared", "verified", "submitting"}, event.Phase) {
		return nil
	}
	if !batchOwnsJob(f, j) || f.VideoBatch.Batch.Status != "running" {
		return batchGateError()
	}
	n := slices.IndexFunc(f.Workflow.Nodes, func(n NodeDTO) bool { return n.ID == j.NodeID })
	if n < 0 || f.Workflow.Nodes[n].Title != j.Title || j.Batch.SourceHash != videoBatchFingerprint(f.Workflow, j.NodeID, nil) {
		return batchGateError()
	}
	if !validBrowserTarget(j.Target) {
		return browserError("原视频节点尚未核对")
	}
	switch event.Phase {
	case "prepared":
		if j.Batch.Command != "prepare" || j.SubmissionStarted {
			return batchGateError()
		}
	case "verified":
		if j.Batch.Command != "verify" || !j.Batch.Prepared || j.SubmissionStarted {
			return batchGateError()
		}
	case "submitting":
		if j.Batch.Command != "submit" || !j.Batch.Verified || f.VideoBatch.Batch.Phase != "submitting" || !batchSubmitCapacity(state, j) {
			return batchGateError()
		}
		if !slices.ContainsFunc(f.VideoBatch.Batch.Items, func(i domain.VideoBatchItem) bool { return i.RunID == j.ID && i.NodeID == j.NodeID }) {
			return batchGateError()
		}
		for _, item := range f.VideoBatch.Batch.Items {
			if item.Status != "cancelled" && !item.Verified {
				return batchGateError()
			}
		}
	}
	return nil
}
