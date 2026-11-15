package app

import (
	"context"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
)

type nodeVideoStatusRepository interface {
	LoadNodeVideoStatus(context.Context, string, []string) (domain.NodeVideoStatusContext, error)
}

// NodeVideoRuns 只读当前页面跟踪的任务块，不读取完整画布或逐份扫描历史正文。
func (s *service) NodeVideoRuns(ctx context.Context, workflowID string, nodeIDs []string) ([]RunDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	if len(nodeIDs) > 256 {
		return nil, domain.ErrInvalidRunScope
	}
	requested := make(map[string]bool, len(nodeIDs))
	ids := make([]string, 0, len(nodeIDs))
	for _, id := range nodeIDs {
		if id == "" || len(id) > 128 || strings.ContainsAny(id, "/\\\x00") {
			return nil, domain.ErrInvalidRunScope
		}
		if !requested[id] {
			requested[id] = true
			ids = append(ids, id)
		}
	}
	repo, ok := s.repo.(nodeVideoStatusRepository)
	if !ok {
		return nil, domain.ErrInvalidRunScope
	}
	input, err := repo.LoadNodeVideoStatus(ctx, workflowID, ids)
	if err != nil {
		return nil, err
	}
	if input.OwnerID != u.ID {
		return nil, ErrNotFound
	}
	chosen := map[string]RunDTO{}
	add := func(run RunDTO, nodeID string) {
		node, exists := input.Nodes[nodeID]
		if !requested[nodeID] || !exists || node.Role != roleVideo || node.MediaDisplayOnly || run.ID == "" {
			return
		}
		if run.Status != "running" {
			started, parseErr := time.Parse(time.RFC3339Nano, run.StartedAt)
			if parseErr == nil {
				for _, result := range node.ResultHistory {
					created, err := time.Parse(time.RFC3339Nano, result.CreatedAt)
					if err == nil && result.RunID != run.ID && created.After(started) {
						return
					}
				}
			}
		}
		run = scopedVideoRun(run, nodeID)
		run.Logs = nil
		if old, exists := chosen[nodeID]; exists && old.ID != run.ID {
			if old.Status == "running" && run.Status != "running" {
				return
			}
			if old.Status == run.Status || old.Status != "running" && run.Status != "running" {
				before, _ := time.Parse(time.RFC3339Nano, old.StartedAt)
				after, _ := time.Parse(time.RFC3339Nano, run.StartedAt)
				if after.Before(before) {
					return
				}
			}
		}
		chosen[nodeID] = previewRun(run)
	}
	for _, run := range input.LegacyRuns {
		add(run, run.VideoNodeID)
	}
	for _, run := range input.Runs {
		if run.Status == "running" {
			s.mu.Lock()
			live := s.runs[run.ID]
			s.mu.Unlock()
			if live == nil {
				run = orphanedIndependentRun(run)
			}
		}
		add(run, run.VideoNodeID)
	}
	// 内存活动注册表不是画布定义；仅对命中的任务取快照，兼容旧 API 在途运行。
	s.mu.Lock()
	live := []*liveRun{}
	for _, run := range s.runs {
		if run.ownerID == u.ID && run.wfID == workflowID && requested[run.videoNodeID] {
			live = append(live, run)
		}
	}
	s.mu.Unlock()
	for _, run := range live {
		add(run.snapshot(), run.videoNodeID)
	}
	if s.canvasVideos != nil {
		jobs, err := s.canvasVideos.LoadNodeStatus(ctx, u.ID, workflowID, ids)
		if err != nil {
			return nil, err
		}
		for _, job := range jobs {
			add(canvasRun(job), job.NodeID)
		}
	}
	if s.browserVideos != nil {
		for _, owner := range []int64{u.ID, 0} {
			state, err := s.browserVideos.LoadNodeStatus(ctx, owner, u.ID, workflowID, ids)
			if err != nil {
				return nil, err
			}
			for _, job := range state.Jobs {
				if requested[job.NodeID] && job.WorkflowID == workflowID && browserJobOwner(owner, job) == u.ID && job.Run.ID != "" {
					add(browserJobRun(job, state), job.NodeID)
				}
			}
		}
	}
	out := make([]RunDTO, 0, len(chosen))
	for _, run := range chosen {
		out = append(out, run)
	}
	slices.SortFunc(out, func(a, b RunDTO) int { return strings.Compare(a.VideoNodeID, b.VideoNodeID) })
	return out, nil
}
