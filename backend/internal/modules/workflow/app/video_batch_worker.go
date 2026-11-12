package app

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/publicerr"
	"context"
	"errors"
	"strings"
	"time"
)

type batchTickKey struct{}
type batchTick struct{ dispatchPending bool }

func (s *service) videoBatchLoop(user ctxutil.User, id, key string, token *int) {
	defer s.imageDeliveryWG.Done()
	defer s.batchWorkers.CompareAndDelete(key, token)
	ctx := ctxutil.WithCurrentUser(s.imageDeliveryCtx, user)
	for ctx.Err() == nil {
		if s.batchUser != nil {
			active, err := s.batchUser(ctx, user.ID)
			if err != nil {
				s.pauseVideoBatch(ctx, id, "账号暂不可用，批次已暂停")
				return
			}
			ctx = ctxutil.WithCurrentUser(s.imageDeliveryCtx, active)
		}
		tick := &batchTick{}
		keep, err := s.advanceVideoBatch(context.WithValue(ctx, batchTickKey{}, tick), id)
		if errors.Is(err, ErrNotFound) {
			return
		}
		if err != nil && s.logger != nil {
			s.logger.Error("video batch checkpoint failed", "workflow", id, "error", err)
		}
		if err == nil && !keep {
			// 先注销再核对；并发继续操作会创建新观察者或被本次核对发现。
			s.batchWorkers.CompareAndDelete(key, token)
			batch, e := s.VideoBatch(ctx, id)
			if e == nil && batch != nil && batch.Status == "running" {
				s.watchVideoBatch(user, id)
			}
			return
		}
		delay := 2 * time.Second
		// 新整批只在创建本站派发记录时快速推进；等待豆包时仍沿用原轮询。
		if err == nil && tick.dispatchPending {
			delay = 25 * time.Millisecond
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}

func (s *service) pauseVideoBatch(ctx context.Context, id, message string) {
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil || f.VideoBatch == nil {
		return
	}
	f.VideoBatch.Batch.Status = "paused"
	f.VideoBatch.Batch.Message = message
	f.VideoBatch.Batch.Version++
	_ = s.storeDefinition(ctx, f)
}

func (s *service) batchRun(ctx context.Context, id, runID string) (RunDTO, error) {
	run, err := s.RunStatus(ctx, id, runID)
	if errors.Is(err, ErrRunNotFound) {
		return s.archivedRun(ctx, id, runID)
	}
	return run, err
}

// 沿用工作流锁串行受理；派发前先落盘原运行编号，恢复仅查同一编号。
func (s *service) advanceVideoBatch(ctx context.Context, id string) (bool, error) {
	unlock := s.lockWorkflow(ctx, id)
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		unlock()
		return false, err
	}
	r := f.VideoBatch
	if r == nil {
		unlock()
		return false, nil
	}
	if r.Batch.Mode == canvasBatchMode {
		defer unlock()
		return s.advanceCanvasVideoBatch(ctx, f)
	}
	if r.Batch.Mode == browserBatchMode {
		defer unlock()
		if tick, ok := ctx.Value(batchTickKey{}).(*batchTick); ok && r.Batch.SubmitAll && r.Batch.Status == "running" {
			for _, item := range r.Batch.Items {
				if item.RunID == "" && item.Status == "queued" && !item.StopRequested {
					tick.dispatchPending = true
					break
				}
			}
		}
		return s.advancePreparedVideoBatch(ctx, f)
	}
	for i, item := range r.Batch.Items {
		if item.Status == "running" || item.Status == "dispatching" {
			batchID := r.Batch.ID
			unlock()
			run, err := s.batchRun(ctx, id, item.RunID)
			return s.observeVideoBatch(ctx, id, batchID, i, item.RunID, run, err)
		}
	}
	if r.Batch.Status != "running" {
		unlock()
		return false, nil
	}
	i := -1
	for index, item := range r.Batch.Items {
		if item.Status == "queued" {
			i = index
			break
		}
	}
	if i < 0 {
		r.Batch.Status = "done"
		r.Batch.Message = "批次已完成，请查看各任务结果"
		r.Batch.Version++
		err = s.storeDefinition(ctx, f)
		unlock()
		return false, err
	}
	models, err := s.videoBatchModels(ctx)
	var node NodeDTO
	var hash string
	if err == nil {
		node, hash, err = s.validateBatchNode(ctx, f, r.Batch.Items[i].NodeID, models)
	}
	if err != nil || hash != r.Fingerprints[r.Batch.Items[i].NodeID] {
		r.Batch.Status = "paused"
		r.Batch.Message = "排队任务的模型、提示词、参数、素材或价格已变化，请检查后取消剩余并重新提交"
		r.Batch.Version++
		err = s.storeDefinition(ctx, f)
		unlock()
		return false, err
	}
	prefix := "rn_"
	if strings.HasPrefix(node.Model, "browser:") {
		prefix = "br_"
	}
	intent := batchRunIntent{BatchID: r.Batch.ID, RunID: prefix + randHex(16)}
	r.Batch.Items[i].Status = "dispatching"
	r.Batch.Items[i].RunID = intent.RunID
	r.Batch.Version++
	if err := s.storeDefinition(ctx, f); err != nil {
		unlock()
		return true, err
	}
	_, startErr := s.startRunLocked(context.WithValue(ctx, batchRunKey{}, intent), id, node.ID, "single")
	unlock()
	if startErr != nil {
		return s.videoBatchStartFailed(ctx, id, intent, i, startErr)
	}
	// 此处写失败保留 dispatching 和已落盘编号，下一轮核对原任务。
	unlock = s.lockWorkflow(ctx, id)
	defer unlock()
	f, err = s.loadDefinition(ctx, id)
	if err != nil {
		return true, err
	}
	if f.VideoBatch == nil || f.VideoBatch.Batch.ID != intent.BatchID {
		return false, nil
	}
	f.VideoBatch.Batch.Items[i].Status = "running"
	f.VideoBatch.Batch.Version++
	return true, s.storeDefinition(ctx, f)
}

func (s *service) videoBatchStartFailed(ctx context.Context, id string, intent batchRunIntent, index int, cause error) (bool, error) {
	// 浏览器任务可能已落盘但账务/写回失败，先查原回执，不能另建任务。
	run, lookup := s.batchRun(ctx, id, intent.RunID)
	if lookup == nil {
		return s.observeVideoBatch(ctx, id, intent.BatchID, index, intent.RunID, run, nil)
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return true, err
	}
	r := f.VideoBatch
	if r == nil || r.Batch.ID != intent.BatchID {
		return false, nil
	}
	item := &r.Batch.Items[index]
	cancelled := r.Batch.Status == "cancelled"
	if errors.Is(lookup, ErrRunNotFound) {
		item.Status = "queued"
		if cancelled {
			item.Status = "cancelled"
		}
		item.RunID = ""
		if !cancelled && !errors.Is(cause, ErrAlreadyRun) {
			r.Batch.Status = "paused"
			r.Batch.Message = publicerr.Generation(cause.Error())
		}
	} else {
		item.Status = "review"
		if !cancelled {
			r.Batch.Status = "paused"
		}
		r.Batch.Message = "提交记录暂无法核对，请联系管理员；不会重复提交"
	}
	r.Batch.Version++
	return r.Batch.Status == "running", s.storeDefinition(ctx, f)
}

func (s *service) observeVideoBatch(ctx context.Context, id, batchID string, index int, runID string, run RunDTO, lookup error) (bool, error) {
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := s.loadDefinition(ctx, id)
	if err != nil {
		return true, err
	}
	r := f.VideoBatch
	if r == nil || r.Batch.ID != batchID || index >= len(r.Batch.Items) || r.Batch.Items[index].RunID != runID {
		return false, nil
	}
	item := &r.Batch.Items[index]
	cancelled := r.Batch.Status == "cancelled"
	if lookup != nil {
		if !errors.Is(lookup, ErrRunNotFound) {
			return true, lookup
		}
		item.Status = "review"
		item.Message = "原任务回执缺失，需管理员核对，不会重新生成"
		r.Batch.Status = "paused"
		r.Batch.Message = item.Message
	} else {
		state, exists := run.States[item.NodeID]
		switch {
		case run.Status == "running":
			if state.VideoProgress != nil && strings.HasPrefix(state.VideoProgress.Phase, "browser_") && r.Batch.Status == "running" {
				r.Batch.Status = "paused"
				r.Batch.Message = "当前豆包任务需要处理，请先在原任务或扩展中继续检查"
				r.Batch.Version++
				return true, s.storeDefinition(ctx, f)
			}
			// 进程重启后只剩运行中存档的 API 请求，不能判定为未提交。
			s.mu.Lock()
			live := s.runs[runID] != nil
			s.mu.Unlock()
			if !strings.HasPrefix(runID, "br_") && !live {
				item.Status = "review"
				item.Message = "服务重启后原任务结果待核对，不会重新生成"
				r.Batch.Status = "paused"
				r.Batch.Message = item.Message
			} else {
				if item.Status == "dispatching" {
					item.Status = "running"
					r.Batch.Version++
					return true, s.storeDefinition(ctx, f)
				}
				return true, nil
			}
		case exists && state.Status == "done" && state.OutputAssetID != "":
			item.Status = "done"
			item.Message = ""
		case exists && state.Status == "failed":
			item.Status = "failed"
			item.Message = publicerr.Generation(state.Error)
			// 只有明确审核拒绝或已结算的失败回执才继续其他项，不重做失败项。
			if state.VideoFailureCode != "content_review" && (state.Usage == nil || !state.Usage.Settled || state.Usage.Status != "failed") {
				r.Batch.Status = "paused"
				r.Batch.Message = "当前任务失败，请检查原因后继续剩余任务；不会自动重做失败项"
			}
		case exists && state.Status == "skipped", run.Status == "stopped":
			item.Status = "cancelled"
			item.Message = "任务已停止；停止本站等待不代表取消上游生成"
			r.Batch.Status = "paused"
			r.Batch.Message = "当前任务已停止，请核对后再继续剩余任务"
		default:
			item.Status = "review"
			item.Message = "原任务已停止或结果待核对，请核对原任务后处理"
			r.Batch.Status = "paused"
			r.Batch.Message = item.Message
		}
	}
	if cancelled {
		r.Batch.Status = "cancelled"
	}
	r.Batch.Version++
	return r.Batch.Status == "running", s.storeDefinition(ctx, f)
}
