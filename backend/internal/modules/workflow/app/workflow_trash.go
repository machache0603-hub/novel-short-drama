package app

import (
	"context"
	"fmt"
	"slices"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
)

func trashBlocked(reason string) error {
	return errs.Conflict(60046, "此画布"+reason+"，暂不能删除；请等待完成或处理原任务后再试")
}

func (s *service) trashRepository(ctx context.Context) (repository.TrashRepository, error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return nil, ErrUnauthorized
	}
	repo, ok := s.repo.(repository.TrashRepository)
	if !ok {
		return nil, fmt.Errorf("workflow repository does not support trash")
	}
	return repo, nil
}

func (s *service) TrashedWorkflows(ctx context.Context) ([]domain.TrashedWorkflow, error) {
	repo, err := s.trashRepository(ctx)
	if err != nil {
		return nil, err
	}
	return repo.TrashedSummaries(ctx)
}

func (s *service) TrashWorkflow(ctx context.Context, id string) error {
	repo, err := s.trashRepository(ctx)
	if err != nil {
		return err
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := repo.LoadIncludingTrash(ctx, id)
	if err != nil {
		return err
	}
	if f.Workflow.PreviewKind != "" {
		return ErrWorkflowPreview
	}
	if f.TrashedAt != "" {
		return nil
	}
	// Archived latest runs are not embedded in the definition. Include their
	// persisted status so a restart cannot make an unfinished run deletable.
	f, err = s.loadLatest(ctx, id)
	if err != nil {
		return err
	}
	if err := s.checkWorkflowTrash(ctx, f); err != nil {
		return err
	}
	return repo.SetTrashed(ctx, id, nowStr())
}

func (s *service) RestoreWorkflow(ctx context.Context, id string) (domain.WorkflowListItem, error) {
	repo, err := s.trashRepository(ctx)
	if err != nil {
		return domain.WorkflowListItem{}, err
	}
	unlock := s.lockWorkflow(ctx, id)
	defer unlock()
	f, err := repo.LoadIncludingTrash(ctx, id)
	if err != nil {
		return domain.WorkflowListItem{}, err
	}
	if err := repo.SetTrashed(ctx, id, ""); err != nil {
		return domain.WorkflowListItem{}, err
	}
	return domain.WorkflowListItem{ID: id, Name: f.Workflow.Name, NodeCount: len(f.Workflow.Nodes), UpdatedAt: f.Workflow.UpdatedAt}, nil
}

// The workflow lock prevents a new save/generation/batch admission while we
// inspect durable checkpoints. Lock order stays workflow -> browser, as in run
// admission and publication. Never cancel a job or alter its billing here.
func (s *service) checkWorkflowTrash(ctx context.Context, f workflowFile) error {
	u, _ := workflowUser(ctx)
	id := f.Workflow.ID
	if s.workflowImageJobRunning(u.ID, id) {
		return trashBlocked("有图片任务正在处理")
	}
	s.mu.Lock()
	active := false
	for _, run := range s.runs {
		if run.ownerID != u.ID || run.wfID != id {
			continue
		}
		run.mu.Lock()
		active = active || run.status == "running"
		run.mu.Unlock()
	}
	s.mu.Unlock()
	if active {
		return trashBlocked("有任务正在运行")
	}
	if f.LastRun != nil && (f.LastRun.Status == "running" || f.LastRun.Status == "paused") {
		return trashBlocked("有运行尚未结束")
	}
	if batchBusy(f.VideoBatch) {
		return trashBlocked("有未结束的批量任务")
	}
	if f.VideoBatch != nil && slices.ContainsFunc(f.VideoBatch.Batch.Items, func(i domain.VideoBatchItem) bool { return i.Status == "review" }) {
		return trashBlocked("有批量任务待核对")
	}
	for _, batch := range f.VideoBatchHistory {
		if slices.ContainsFunc(batch.Items, func(i domain.VideoBatchItem) bool { return i.Status == "review" }) {
			return trashBlocked("有批量任务待核对")
		}
	}
	nodes := append(append([]domain.NodeDTO(nil), f.Workflow.Nodes...), f.DeletedNodeHistory...)
	for _, node := range nodes {
		if g := node.ImageGeneration; g != nil && (g.Paused || g.Status == "running" || g.Status == "paused" || g.Status == "review") {
			return trashBlocked("有图片任务未完成或待核对")
		}
	}
	if s.imageDeliveries != nil {
		items, err := s.imageDeliveries.List(ctx)
		if err != nil {
			return err
		}
		for _, item := range items {
			if item.OwnerID == u.ID && item.WorkflowID == id {
				return trashBlocked("有图片结果正在取回或待管理员核对")
			}
		}
	}
	if s.imageSubmissions != nil {
		items, err := s.imageSubmissions.List(ctx)
		if err != nil {
			return err
		}
		for _, item := range items {
			if item.Delivery.OwnerID == u.ID && item.Delivery.WorkflowID == id {
				return trashBlocked("有图片任务正在排队或等待恢复")
			}
		}
	}
	if s.browserVideos != nil {
		// The new protocol is stored separately; read errors also block deletion.
		if active, err := s.canvasActive(ctx, id); err != nil {
			return err
		} else if active {
			return trashBlocked("有画布协议任务未完成或待核对")
		}
		s.browserMu.Lock()
		defer s.browserMu.Unlock()
		for _, owner := range []int64{u.ID, 0} {
			state, err := s.browserVideos.Load(ctx, owner)
			if err != nil {
				return err
			}
			for _, job := range state.Jobs {
				if browserJobOwner(owner, job) == u.ID && job.WorkflowID == id && browserPending(job) {
					return trashBlocked("有豆包任务未完成、已暂停或待核对")
				}
			}
		}
	}
	if s.browserVideos == nil {
		if active, err := s.canvasActive(ctx, id); err != nil {
			return err
		} else if active {
			return trashBlocked("有画布协议任务未完成或待核对")
		}
	}
	return nil
}
