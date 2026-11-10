package app

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

const browserBatchMode = "doubao_prepare_all"

func samePreparingBatch(ctx context.Context, j domain.BrowserVideoJob, node string) bool {
	i, ok := ctx.Value(batchRunKey{}).(batchRunIntent)
	return ok && i.PrepareAll && j.Batch != nil && j.Batch.ID == i.BatchID && (node == "" || j.NodeID != node)
}

func preparedBatchOwner(f workflowFile) int64 {
	return f.VideoBatch.BrowserOwner
}

func batchOwnsJob(f workflowFile, j domain.BrowserVideoJob) bool {
	return j.Batch != nil && f.VideoBatch != nil && j.Batch.ID == f.VideoBatch.Batch.ID && j.WorkflowID == f.Workflow.ID && browserJobOwner(f.OwnerID, j) == f.OwnerID
}

// 调用者持有工作流锁。浏览器任务各自持久化，批次只管理准备屏障，不另行生成或结算。
func (s *service) advancePreparedVideoBatch(ctx context.Context, f workflowFile) (bool, error) {
	r := f.VideoBatch
	before, _ := json.Marshal(r.Batch)
	owner := preparedBatchOwner(f)
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, owner)
	if err == nil && r.Batch.Status == "cancelled" {
		err = s.cancelPreparedJobs(ctx, f, owner, &state)
	}
	s.browserMu.Unlock()
	if err != nil {
		return true, err
	}
	if r.Batch.Status == "cancelled" {
		f, err = s.loadDefinition(ctx, f.Workflow.ID)
		if err != nil {
			return true, err
		}
		r = f.VideoBatch
	}
	if owner == 0 && r.Batch.Status == "running" && r.Batch.Phase == "preparing" {
		demand := map[string]int{}
		for _, item := range r.Batch.Items {
			i := browserJobIndex(state, item.RunID, "")
			if i >= 0 && (state.Jobs[i].DeviceID != "" || browserTerminal(state.Jobs[i])) {
				continue
			}
			for _, n := range f.Workflow.Nodes {
				if n.ID == item.NodeID {
					_, model, _ := browserModel(n.Model)
					demand[model]++
					break
				}
			}
		}
		if !preparedPoolHasCapacity(state, demand, time.Now()) {
			r.Batch.Status, r.Batch.Message = "paused", "号池剩余额度不足，已暂停整批准备；请等待额度恢复后继续，或取消未提交任务"
		}
	}
	for i := range r.Batch.Items {
		item := &r.Batch.Items[i]
		if item.RunID == "" {
			if r.Batch.Status == "cancelled" {
				item.Status = "cancelled"
			}
			continue
		}
		index := browserJobIndex(state, item.RunID, "")
		if index < 0 {
			// dispatching 意图落盘后、创建前崩溃：原编号确实不存在，继续创建同一编号。
			if item.Status == "dispatching" {
				continue
			}
			item.Status, item.Message = "review", "原任务记录缺失，请核对；不会重新生成"
			r.Batch.Status, r.Batch.Message = "paused", item.Message
			continue
		}
		j := state.Jobs[index]
		if !batchOwnsJob(f, j) {
			return false, ErrUnauthorized
		}
		item.Prepared, item.Verified, item.Submitted = j.Batch.Prepared, j.Batch.Verified, j.SubmissionStarted
		item.Progress = browserJobRun(j, state).States[j.NodeID].VideoProgress
		item.Message = ""
		switch {
		case browserTerminal(j) && !j.Published:
			item.Status = "running"
		case j.Phase == "done":
			item.Status = "done"
		case j.Phase == "failed":
			item.Status, item.Message = "failed", browserJobMessage(j)
		case j.Phase == "stopped":
			item.Status = "cancelled"
		case j.Phase == "attention":
			item.Status, item.Message = "preparing", browserJobMessage(j)
			if j.SubmissionStarted {
				item.Status = "review"
			}
			if r.Batch.Status == "running" {
				r.Batch.Status, r.Batch.Message = "paused", "任务「"+item.Title+"」需要处理："+item.Message
			}
		case j.Phase == "prepared":
			item.Status = "prepared"
		case j.Phase == "verified":
			item.Status = "verified"
		case j.Phase == "queued":
			item.Status = "queued"
		case j.Phase == "preparing":
			item.Status = "preparing"
		case j.Phase == "submitting":
			item.Status = "submitting"
		default:
			item.Status = "running"
		}
	}
	if r.Batch.Status == "running" {
		for i, item := range r.Batch.Items {
			if item.RunID != "" && browserJobIndex(state, item.RunID, "") >= 0 {
				continue
			}
			if item.Status != "queued" && item.Status != "dispatching" {
				continue
			}
			models, e := s.videoBatchModels(ctx)
			var n NodeDTO
			var hash string
			if e == nil {
				n, hash, e = s.validateBatchNode(ctx, f, item.NodeID, models)
			}
			if e != nil || hash != r.Fingerprints[item.NodeID] || n.Title != item.Title {
				r.Batch.Status, r.Batch.Message = "paused", "排队任务的名称、提示词、素材、参数或价格已变化，请取消剩余任务后重新检查"
				break
			}
			if item.RunID == "" {
				item.RunID = "br_" + randHex(16)
			}
			item.Status = "dispatching"
			r.Batch.Items[i] = item
			r.Batch.Version++
			if e = s.storeDefinition(ctx, f); e != nil {
				return true, e
			}
			intent := batchRunIntent{BatchID: r.Batch.ID, RunID: item.RunID, PrepareAll: true, Order: i}
			_, e = s.startRunLocked(context.WithValue(ctx, batchRunKey{}, intent), f.Workflow.ID, n.ID, "single")
			if e != nil && !errors.Is(e, ErrAlreadyRun) {
				r.Batch.Status, r.Batch.Message = "paused", "任务「"+item.Title+"」准备受理失败，请检查模型、素材或余额后继续"
				r.Batch.Version++
				return true, s.storeDefinition(ctx, f)
			}
			return true, e
		}
	}
	if r.Batch.Status == "running" {
		allPrepared, allVerified, allTerminal := true, true, true
		for _, item := range r.Batch.Items {
			allPrepared = allPrepared && item.Prepared
			allVerified = allVerified && item.Verified
			terminal := slices.Contains([]string{"done", "failed", "cancelled"}, item.Status)
			allTerminal = allTerminal && terminal
			if terminal && !item.Submitted && r.Batch.Phase != "tracking" {
				r.Batch.Status, r.Batch.Message = "paused", "有任务在提交前结束，整批未开始发送；请核对后取消剩余任务"
			}
		}
		if allTerminal {
			r.Batch.Status, r.Batch.Message = "done", "批次已完成，请查看各任务结果"
		}
		if r.Batch.Status == "running" && allPrepared && r.Batch.Phase == "preparing" {
			r.Batch.Phase = "verifying"
		}
		if r.Batch.Status == "running" && allVerified && r.Batch.Phase == "verifying" {
			r.Batch.Phase = "submitting"
		}
		if r.Batch.Status == "running" && slices.Contains([]string{"verifying", "submitting"}, r.Batch.Phase) {
			// 屏障释放前再次校验所有本地草稿，不能发送已经修改过的任务。
			models, e := s.videoBatchModels(ctx)
			if e != nil {
				return true, e
			}
			for _, item := range r.Batch.Items {
				if item.Submitted {
					continue
				}
				n, hash, e := s.validateBatchNode(ctx, f, item.NodeID, models)
				if e != nil || hash != r.Fingerprints[item.NodeID] || n.Title != item.Title {
					r.Batch.Status, r.Batch.Message = "paused", "任务内容或名称已变化，尚未提交的任务已暂停，请核对后重新准备"
					break
				}
			}
		}
		if r.Batch.Status == "running" && r.Batch.Phase == "submitting" && slices.ContainsFunc(r.Batch.Items, func(i domain.VideoBatchItem) bool {
			return !i.Submitted && !slices.Contains([]string{"done", "failed", "cancelled"}, i.Status)
		}) == false {
			r.Batch.Phase = "tracking"
		}
	}
	after, _ := json.Marshal(r.Batch)
	if string(before) != string(after) {
		r.Batch.Version++
		if err := s.storeDefinition(ctx, f); err != nil {
			return true, err
		}
	}
	// 先持久化整批屏障，再逐项写执行指令。中断重进会补齐相同指令。
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err = s.browserVideos.Load(ctx, owner)
	if err != nil {
		return true, err
	}
	changed := false
	for i := range state.Jobs {
		j := &state.Jobs[i]
		if !batchOwnsJob(f, *j) || browserTerminal(*j) || j.SubmissionStarted {
			continue
		}
		command := "wait"
		if r.Batch.Status == "running" {
			switch r.Batch.Phase {
			case "preparing":
				if !j.Batch.Prepared {
					command = "prepare"
				}
			case "verifying":
				if !j.Batch.Verified {
					command = "verify"
				}
			case "submitting":
				command = "submit"
			}
		}
		if j.Batch.Command != command {
			j.Batch.Command = command
			if command == "verify" || command == "submit" {
				j.Phase = "preparing"
			}
			j.Revision++
			changed = true
		}
	}
	if changed {
		if err := s.saveBrowserState(ctx, owner, state); err != nil {
			return true, err
		}
	}
	return r.Batch.Status == "running" || slices.ContainsFunc(r.Batch.Items, func(i domain.VideoBatchItem) bool {
		return slices.Contains([]string{"running", "submitting", "dispatching", "review"}, i.Status)
	}), nil
}

// 先落盘终止意图，再幂等发布/释放预占。崩溃或账务故障后由批次监视器续做。
func (s *service) cancelPreparedJobs(ctx context.Context, f workflowFile, owner int64, state *domain.BrowserVideoState) error {
	for i := range state.Jobs {
		j := &state.Jobs[i]
		if !batchOwnsJob(f, *j) || j.SubmissionStarted || browserTerminal(*j) {
			continue
		}
		j.Batch.Command = "wait"
		j.Phase, j.Run.Status, j.Run.FinishedAt = "stopped", "stopped", nowStr()
		st := j.Run.States[j.NodeID]
		st.Status, st.VideoProgress = "skipped", nil
		j.Run.States[j.NodeID] = st
		j.Revision++
	}
	if err := s.saveBrowserState(ctx, owner, *state); err != nil {
		return err
	}
	for i := range state.Jobs {
		j := &state.Jobs[i]
		if batchOwnsJob(f, *j) && browserTerminal(*j) && !j.Published {
			if err := s.publishBrowserVideo(ctx, j); err != nil {
				return err
			}
		}
	}
	return s.saveBrowserState(ctx, owner, *state)
}

func (s *service) controlPreparedVideoBatch(ctx context.Context, f workflowFile, req domain.VideoBatchAction, user ctxutil.User) (*domain.VideoBatchDTO, error) {
	r := f.VideoBatch
	if !slices.Contains([]string{"pause", "resume", "cancel"}, req.Action) {
		return nil, batchError("批次操作无效")
	}
	if r.Batch.Status == "done" || r.Batch.Status == "cancelled" {
		return copyBatch(r), nil
	}
	if req.Action == "resume" && r.Batch.Status != "paused" {
		return copyBatch(r), nil
	}
	if req.Action == "resume" && slices.ContainsFunc(r.Batch.Items, func(i domain.VideoBatchItem) bool { return i.Status == "review" }) {
		return nil, batchError("有任务提交结果待核对，请先核对原节点；不会重新生成")
	}
	switch req.Action {
	case "pause":
		r.Batch.Status, r.Batch.Message = "paused", "已暂停后续准备与发送，已提交任务继续跟踪"
	case "cancel":
		r.Batch.Status, r.Batch.Message = "cancelled", "已取消未提交任务，已提交任务继续跟踪"
	case "resume":
		r.Batch.Status, r.Batch.Message = "running", ""
	}
	r.Batch.Version++
	if err := s.storeDefinition(ctx, f); err != nil {
		return nil, err
	}
	// 即使下面的浏览器状态或退款写入失败，也继续核对已持久化的控制意图。
	s.watchVideoBatch(user, f.Workflow.ID)
	s.browserMu.Lock()
	owner := preparedBatchOwner(f)
	state, err := s.browserVideos.Load(ctx, owner)
	if err == nil {
		for i := range state.Jobs {
			j := &state.Jobs[i]
			if !batchOwnsJob(f, *j) || browserTerminal(*j) || j.SubmissionStarted {
				continue
			}
			j.Batch.Command = "wait"
			if req.Action == "resume" && j.Phase == "attention" {
				j.Phase, j.ErrorCode = "preparing", ""
				j.Batch.Resume++
			}
			j.Revision++
		}
		err = s.saveBrowserState(ctx, owner, state)
		if err == nil && req.Action == "cancel" {
			err = s.cancelPreparedJobs(ctx, f, owner, &state)
		}
	}
	s.browserMu.Unlock()
	if err != nil {
		return nil, err
	}
	if req.Action == "cancel" {
		f, err = s.loadDefinition(ctx, f.Workflow.ID)
		if err != nil {
			return nil, err
		}
		r = f.VideoBatch
		for i := range r.Batch.Items {
			item := &r.Batch.Items[i]
			index := browserJobIndex(state, item.RunID, "")
			if item.RunID == "" || index >= 0 && !state.Jobs[index].SubmissionStarted {
				r.Batch.Items[i].Status = "cancelled"
			} else if index >= 0 {
				item.Submitted = true
				item.Status = "running"
			}
		}
		r.Batch.Version++
		if err = s.storeDefinition(ctx, f); err != nil {
			return nil, err
		}
	}
	s.watchVideoBatch(user, f.Workflow.ID)
	return copyBatch(r), nil
}
