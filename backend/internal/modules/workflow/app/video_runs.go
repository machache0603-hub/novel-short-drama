package app

import (
	"context"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"errors"
)

// Only explicitly single video tasks may share a canvas. Branch/text runs keep
// the existing exclusive reservation; every submitted task keeps its own ID.
func singleVideoNode(wf WorkflowDTO, from, mode string) string {
	if mode != runModeSingle {
		return ""
	}
	for _, node := range wf.Nodes {
		if node.ID == from && node.Role == roleVideo && !node.MediaDisplayOnly {
			return node.ID
		}
	}
	return ""
}

func (s *service) liveRunConflict(owner int64, workflowID, videoNodeID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, r := range s.runs {
		if r.ownerID != owner || r.wfID != workflowID {
			continue
		}
		r.mu.Lock()
		conflict := r.status == "running" && (videoNodeID == "" || r.videoNodeID == "" || r.videoNodeID == videoNodeID)
		r.mu.Unlock()
		if conflict {
			return true
		}
	}
	return false
}

func videoBatchOwnsNode(f workflowFile, nodeID string) bool {
	if f.VideoBatch == nil {
		return false
	}
	for _, item := range f.VideoBatch.Batch.Items {
		if item.NodeID == nodeID {
			return true
		}
	}
	return false
}

func scopedVideoRun(run RunDTO, nodeID string) RunDTO {
	run.VideoNodeID = nodeID
	state, ok := run.States[nodeID]
	run.States = map[string]NodeRunDTO{}
	if ok {
		run.States[nodeID] = state
	}
	return run
}

func storedVideoRunRank(f workflowFile, id string) int {
	if f.LastRunID == id {
		return len(f.RunIDs) + len(f.Runs) + 1
	}
	for i, runID := range f.RunIDs {
		if runID == id {
			return len(f.RunIDs) - i
		}
	}
	for i, run := range f.Runs {
		if run.ID == id {
			return len(f.Runs) - i
		}
	}
	if f.LastRun != nil && f.LastRun.ID == id {
		return len(f.Runs) + 1
	}
	return 0
}

// New snapshots carry their scope. Old connector snapshots get it only in this
// projection, without rewriting their persisted Run or original checkpoint.
func projectVideoRun(detail *WorkflowDetail, f workflowFile, run RunDTO, nodeID string) {
	if nodeID == "" || !slices.ContainsFunc(detail.Workflow.Nodes, func(node NodeDTO) bool { return node.ID == nodeID }) {
		return
	}
	if run.Status != "running" {
		started, parseErr := time.Parse(time.RFC3339Nano, run.StartedAt)
		if parseErr == nil {
			for _, node := range detail.Workflow.Nodes {
				if node.ID != nodeID {
					continue
				}
				for _, result := range node.ResultHistory {
					created, err := time.Parse(time.RFC3339Nano, result.CreatedAt)
					if err == nil && result.RunID != run.ID && created.After(started) {
						return // A pruned connector record must not hide a newer saved result.
					}
				}
			}
		}
	}
	run = scopedVideoRun(run, nodeID)
	for i, old := range detail.VideoRuns {
		if old.VideoNodeID != nodeID {
			continue
		}
		if old.ID != run.ID {
			if old.Status == "running" && run.Status != "running" {
				return
			}
			if old.Status == run.Status || old.Status != "running" && run.Status != "running" {
				before, _ := time.Parse(time.RFC3339Nano, old.StartedAt)
				after, _ := time.Parse(time.RFC3339Nano, run.StartedAt)
				if after.Before(before) || after.Equal(before) && storedVideoRunRank(f, old.ID) > storedVideoRunRank(f, run.ID) {
					return
				}
			}
		}
		detail.VideoRuns[i] = run
		return
	}
	detail.VideoRuns = append(detail.VideoRuns, run)
}

func projectStoredVideoRuns(detail *WorkflowDetail, f workflowFile) {
	for i := len(f.Runs) - 1; i >= 0; i-- {
		run := f.Runs[i]
		projectVideoRun(detail, f, run, run.VideoNodeID)
	}
	if f.LastRun != nil {
		projectVideoRun(detail, f, *f.LastRun, f.LastRun.VideoNodeID)
	}
	slices.SortFunc(detail.VideoRuns, func(a, b RunDTO) int { return strings.Compare(a.VideoNodeID, b.VideoNodeID) })
}

// One multiplexed read per canvas keeps 30 queued tasks from issuing 30 full
// connector-store reads on every polling tick. It never resumes or submits.
type nodeVideoOverviewRepository interface {
	LoadTaskOverview(context.Context, string) (domain.NodeTaskOverview, error)
}
type storedVideoRunRepository interface {
	ListStoredVideoRuns(context.Context, string) ([]RunDTO, error)
}

func (s *service) VideoRuns(ctx context.Context, workflowID string) ([]RunDTO, error) {
	canvasMu := s.canvasUserMutex(ctx)
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	// 生产仓库提供独立索引；旧手写测试仓库只兼容其基础接口。
	var overview domain.NodeTaskOverview
	if repo, ok := s.repo.(nodeVideoOverviewRepository); ok {
		overview, err = repo.LoadTaskOverview(ctx, workflowID)
	} else {
		var f workflowFile
		f, err = s.loadDefinition(ctx, workflowID)
		overview = domain.NodeTaskOverview{WorkflowID: workflowID, Nodes: map[string]NodeDTO{}, LastRunID: f.LastRunID, RunIDs: f.RunIDs}
		for _, n := range f.Workflow.Nodes {
			overview.Nodes[n.ID] = n
		}
	}
	if err != nil {
		return nil, err
	}
	chosen := map[string]RunDTO{}
	rank := func(id string) int {
		if id == overview.LastRunID {
			return len(overview.RunIDs) + 1
		}
		for i, v := range overview.RunIDs {
			if v == id {
				return len(overview.RunIDs) - i
			}
		}
		return 0
	}
	add := func(run RunDTO, nodeID string) {
		node, exists := overview.Nodes[nodeID]
		if !exists || node.Role != roleVideo || node.MediaDisplayOnly {
			return
		}
		if run.Status != "running" {
			started, e := time.Parse(time.RFC3339Nano, run.StartedAt)
			if e == nil {
				for _, result := range node.ResultHistory {
					created, e := time.Parse(time.RFC3339Nano, result.CreatedAt)
					if e == nil && result.RunID != run.ID && created.After(started) {
						return
					}
				}
			}
		}
		run = scopedVideoRun(run, nodeID)
		old, exists := chosen[nodeID]
		if exists && old.ID != run.ID {
			if old.Status == "running" && run.Status != "running" {
				return
			}
			if old.Status == run.Status || old.Status != "running" && run.Status != "running" {
				before, _ := time.Parse(time.RFC3339Nano, old.StartedAt)
				after, _ := time.Parse(time.RFC3339Nano, run.StartedAt)
				if after.Before(before) || after.Equal(before) && rank(old.ID) > rank(run.ID) {
					return
				}
			}
		}
		chosen[nodeID] = previewRun(run)
	}
	if repo, ok := s.repo.(storedVideoRunRepository); ok {
		runs, e := repo.ListStoredVideoRuns(ctx, workflowID)
		if e != nil {
			return nil, e
		}
		for _, run := range runs {
			add(run, run.VideoNodeID)
		}
	} else if overview.LastRunID != "" {
		if repo, ok := s.repo.(definitionRepository); ok {
			run, e := repo.LoadRun(ctx, workflowID, overview.LastRunID)
			if e != nil && !errors.Is(e, ErrRunNotFound) {
				return nil, e
			}
			if e == nil {
				add(run, run.VideoNodeID)
			}
		}
	}
	if repo, ok := s.repo.(independentRunRepository); ok {
		runs, e := repo.ListIndependentRuns(ctx, workflowID)
		if e != nil {
			return nil, e
		}
		for _, run := range runs {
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
	}
	s.mu.Lock()
	live := []*liveRun{}
	for _, run := range s.runs {
		if run.ownerID == u.ID && run.wfID == workflowID && run.videoNodeID != "" {
			live = append(live, run)
		}
	}
	s.mu.Unlock()
	for _, run := range live {
		add(run.snapshot(), run.videoNodeID)
	}
	if s.canvasVideos != nil {
		canvasMu.Lock()
		state, e := s.loadCanvasState(ctx, u.ID)
		if e == nil {
			for _, j := range state.Jobs {
				if j.WorkflowID == workflowID && (canvasPending(j) || j.Run.VideoNodeID != "" || rank(j.ID) > 0) {
					add(canvasRun(j), j.NodeID)
				}
			}
		}
		canvasMu.Unlock()
		if e != nil {
			return nil, e
		}
	}
	if s.browserVideos != nil {
		s.browserMu.Lock()
		for _, owner := range []int64{u.ID, 0} {
			state, e := s.browserVideos.Load(ctx, owner)
			if e != nil {
				s.browserMu.Unlock()
				return nil, e
			}
			for _, j := range state.Jobs {
				if browserJobOwner(owner, j) == u.ID && j.WorkflowID == workflowID && (browserPending(j) || j.Run.VideoNodeID != "" || rank(j.ID) > 0) {
					add(browserJobRun(j, state), j.NodeID)
				}
			}
		}
		s.browserMu.Unlock()
	}
	out := make([]RunDTO, 0, len(chosen))
	for _, run := range chosen {
		out = append(out, run)
	}
	slices.SortFunc(out, func(a, b RunDTO) int { return strings.Compare(a.VideoNodeID, b.VideoNodeID) })
	return out, nil
}

// Connector adapters call this before taking their own store mutex so lock
// ordering remains workflow -> connector store. Their own-node check remains
// inside that mutex, including the existing original-batch replay handling.
func (s *service) otherVideoRunConflict(ctx context.Context, workflowID, nodeID, channel string) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	if ctxutil.IsReadOnly(ctx) {
		return ErrUnauthorized
	}
	if s.liveRunConflict(u.ID, workflowID, nodeID) {
		return ErrAlreadyRun
	}
	var persisted []RunDTO
	if repo, ok := s.repo.(nodeVideoStatusRepository); ok {
		scope, err := repo.LoadNodeVideoStatus(ctx, workflowID, []string{nodeID})
		if err != nil {
			return err
		}
		persisted = scope.Runs
	} else if repo, ok := s.repo.(independentRunRepository); ok {
		// 仅兼容旧手写测试仓库；生产节点仓库必须走限定读取。
		var err error
		persisted, err = repo.ListIndependentRuns(ctx, workflowID)
		if err != nil {
			return err
		}
	}
	for _, run := range persisted {
		if run.Status == "running" && (run.VideoNodeID == "" || run.VideoNodeID == nodeID) {
			return ErrAlreadyRun
		}
	}

	if channel != "canvas" {
		if active, err := s.canvasActive(ctx, workflowID, nodeID); err != nil {
			return err
		} else if active {
			return ErrAlreadyRun
		}
	}
	if channel != "browser" {
		if active, err := s.browserActive(ctx, workflowID, nodeID); err != nil {
			return err
		} else if active {
			return ErrAlreadyRun
		}
	}
	return nil
}
