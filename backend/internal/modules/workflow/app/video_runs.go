package app

import (
	"context"
	"slices"
	"strings"
	"time"

	"backend/internal/pkg/ctxutil"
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
func (s *service) VideoRuns(ctx context.Context, workflowID string) ([]RunDTO, error) {
	detail, err := s.Get(ctxutil.WithReadOnly(ctx, true), workflowID)
	if err != nil {
		return nil, err
	}
	if detail.VideoRuns == nil {
		return []RunDTO{}, nil
	}
	for i := range detail.VideoRuns {
		detail.VideoRuns[i] = previewRun(detail.VideoRuns[i])
	}
	return detail.VideoRuns, nil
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
