package app

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

func browserUsageID(owner int64, jobID string) string {
	return "ur_browser_" + browserHash(fmt.Sprintf("%d:%s", owner, jobID))[:32]
}

func browserUsageRecord(ctx context.Context, owner int64, j domain.BrowserVideoJob, state domain.BrowserVideoState) domain.UsageRecord {
	owner = browserJobOwner(owner, j)
	now := time.Now().UTC().Format(time.RFC3339Nano)
	r := domain.UsageRecord{ID: browserUsageID(owner, j.ID), UserID: owner, UserName: fmt.Sprintf("用户 #%d", owner), CreatedAt: j.Run.StartedAt}
	backfill := j.UsageRecord == nil && (j.Phase != "queued" || j.Revision > 1)
	if j.UsageRecord != nil {
		r = *j.UsageRecord
		r.Events = append([]domain.UsageEvent(nil), r.Events...)
	}
	if u, ok := ctxutil.CurrentUser(ctx); ok && u.ID == owner && u.Name != "" {
		r.UserName = cleanUsageText(u.Name, nil)
	}
	if j.UsageRecord == nil && !backfill {
		r.RequestID = ctxutil.RequestID(ctx)
	}
	if r.CreatedAt == "" {
		r.CreatedAt = now
	}
	r.ID, r.UserID = browserUsageID(owner, j.ID), owner
	r.Kind, r.Title, r.Model, r.Provider = "video", cleanUsageText(j.Title, nil), j.Model, "豆包个人账号"
	r.WorkflowID, r.NodeID, r.RunID = j.WorkflowID, j.NodeID, j.ID
	r.ExecutionMode, r.WalletTracked, r.Usage = "personal_browser", false, nil
	if j.Pool {
		r.ExecutionMode, r.WalletTracked, r.Provider = "pool_browser", true, "网站豆包账号池"
		if j.Billing != nil {
			r.Usage = j.Billing.Usage
		}
	}
	phase := j.Phase
	if browserTerminal(j) && !j.Published {
		phase = "saving"
	}
	labels := map[string]string{"queued": "等待浏览器领取", "preparing": "准备画布与参考素材", "submitting": "正在提交网页任务", "accepted": "网页任务已受理", "generating": "网页生成中", "downloading": "下载并回传视频", "saving": "保存任务结果", "done": "视频已保存到画布", "failed": "生成失败", "stopped": "已停止本站等待", "attention": "已暂停，等待处理"}
	label := labels[phase]
	if phase == "prepared" {
		label = "本任务已准备，等待整批核对"
	} else if phase == "verified" {
		label = "本任务已核对，等待整批发送"
	}
	if phase == "downloading" {
		label = browserDeliveryLabel(j)
	}
	if j.Pool && phase == "queued" {
		label = poolWaitLabel(state, j.Model)
	}
	if label == "" {
		label = "等待状态同步"
	}
	r.Status, r.Error, r.FinishedAt = "running", "", ""
	switch phase {
	case "queued":
		r.Status = "queued"
	case "attention":
		r.Status, r.Error = "paused", browserMessages[j.ErrorCode]
	case "done":
		r.Status, r.FinishedAt = "succeeded", j.Run.FinishedAt
	case "failed":
		r.Status, r.Error, r.FinishedAt = "failed", browserMessages[j.ErrorCode], j.Run.FinishedAt
	case "stopped":
		r.Status, r.FinishedAt = "cancelled", j.Run.FinishedAt
	}
	if j.ErrorCode == "canvas_adapter" && phase == "attention" {
		label = "视频节点提交尚未接通"
	}
	if r.Error != "" {
		label += "：" + r.Error
	}
	if (phase == "preparing" || phase == "attention") && browserPreparationLabel(j) != "" {
		label = browserPreparationLabel(j)
		if phase == "attention" {
			r.Error = label
		}
	}
	progress := &domain.UsageProgress{Phase: phase, Label: label, UpdatedAt: now}
	if phase != "attention" && phase != "failed" && phase != "stopped" {
		if stage := browserVideoProgress(phase, j.GenerationPercent); stage != nil && stage.Kind != "indeterminate" {
			value := stage.Progress
			progress.Percent = &value
		}
	}
	if phase == "queued" {
		progress.Queue = poolQueue(state, j)
	}
	previous := r.Progress
	changed := previous == nil || previous.Phase != phase || previous.Label != label
	if !changed && reflect.DeepEqual(previous.Percent, progress.Percent) {
		progress.UpdatedAt = previous.UpdatedAt
	}
	r.Progress = progress
	if changed {
		message := label
		if backfill {
			message = "补录浏览器任务当前状态，较早阶段时间未完整记录；" + message
			r.Historical = true
		}
		level := "info"
		if r.Status == "paused" {
			level = "warning"
		}
		if r.Status == "failed" {
			level = "error"
		}
		r.Events = append(r.Events, domain.UsageEvent{Time: now, Level: level, Message: message})
		if len(r.Events) > 256 {
			r.Events = r.Events[len(r.Events)-256:]
		}
		if previous != nil && previous.Phase == "queued" && phase != "queued" && phase != "stopped" {
			r.StartedAt = now
		}
	}
	if r.FinishedAt != "" {
		if start, err := time.Parse(time.RFC3339Nano, r.CreatedAt); err == nil {
			if end, err := time.Parse(time.RFC3339Nano, r.FinishedAt); err == nil {
				r.DurationMs = max(0, end.Sub(start).Milliseconds())
			}
		}
	}
	// Terminal audit metadata stays frozen even if the connection is later removed.
	if r.Browser == nil || !browserTerminal(j) || !j.Published || previous == nil || previous.Phase != phase {
		r.Browser = &domain.BrowserUsage{SubmissionStarted: j.SubmissionStarted, ReferenceCount: len(j.References)}
		if j.Preparation != nil {
			r.Browser.ReferenceTimings = domain.MergeReferenceTimings(nil, j.Preparation.ReferenceTimings)
		}
		for _, d := range state.Devices {
			if d.ID == j.DeviceID {
				r.Browser.ConnectionName = cleanUsageText(d.Name, nil)
				r.Browser.CanvasSaved = d.CanvasCache.URL != ""
				if !d.LastSeen.IsZero() {
					r.Browser.LastSeen = d.LastSeen.UTC().Format(time.RFC3339Nano)
				}
				break
			}
		}
	}
	// Stable identity survives renaming, Cookie replacement and queue pruning.
	if r.Browser != nil && r.Browser.ConnectionID != j.DeviceID {
		browser := *r.Browser
		browser.ConnectionID = j.DeviceID
		r.Browser = &browser
	}
	return r
}

// Caller holds browserMu. Persist the queue and audit checkpoint together first.
// Audit projection failure cannot turn an already accepted task into a rejection.
func (s *service) saveBrowserState(ctx context.Context, owner int64, state domain.BrowserVideoState) error {
	s.prepareBrowserUsage(ctx, owner, &state)
	if err := s.browserVideos.Save(ctx, owner, state); err != nil {
		return err
	}
	s.syncBrowserPrepareLeases(owner, state)
	s.browserEvents.notify(owner)
	if owner == 0 {
		seen := map[int64]bool{}
		for _, j := range state.Jobs {
			if !seen[j.OwnerID] {
				s.browserEvents.notify(j.OwnerID)
				seen[j.OwnerID] = true
			}
		}
	}
	if err := s.syncBrowserUsage(ctx, state); err != nil && s.logger != nil {
		s.logger.Error("同步个人账号使用记录失败，将在下次同步恢复", "owner", owner, "error", err)
	}
	return nil
}

func (s *service) prepareBrowserUsage(ctx context.Context, owner int64, state *domain.BrowserVideoState) bool {
	changed := false
	for i := range state.Jobs {
		if pauseStaleBrowserDelivery(&state.Jobs[i], time.Now()) {
			changed = true
		}
		record := browserUsageRecord(ctx, owner, state.Jobs[i], *state)
		if !reflect.DeepEqual(state.Jobs[i].UsageRecord, &record) {
			state.Jobs[i].UsageRecord = &record
			changed = true
		}
	}
	return changed
}

func (s *service) syncBrowserUsage(ctx context.Context, state domain.BrowserVideoState) error {
	if s.usage == nil {
		return nil
	}
	for _, j := range state.Jobs {
		if j.UsageRecord == nil {
			continue
		}
		old, err := s.usage.Get(ctx, j.UsageRecord.ID)
		if err != nil && !errors.Is(err, repository.ErrUsageNotFound) {
			return err
		}
		if err == nil && reflect.DeepEqual(old, *j.UsageRecord) {
			continue
		}
		if err := s.usage.Save(ctx, *j.UsageRecord); err != nil {
			return err
		}
	}
	return nil
}

func (s *service) reconcileBrowserUsage(ctx context.Context) error {
	if s.browserVideos == nil || s.usage == nil {
		return nil
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	states, err := s.browserVideos.List(ctx)
	if err != nil {
		return err
	}
	for owner, state := range states {
		if s.prepareBrowserUsage(ctx, owner, &state) {
			if err := s.browserVideos.Save(ctx, owner, state); err != nil {
				return err
			}
			s.browserEvents.notify(owner)
			if owner == 0 {
				for _, j := range state.Jobs {
					s.browserEvents.notify(j.OwnerID)
				}
			}
		}
		if err := s.syncBrowserUsage(ctx, state); err != nil {
			return err
		}
	}
	return nil
}
