package app

import (
	"context"
	"errors"
	"slices"
	"strings"
	"unicode/utf8"
)

func previewState(st NodeRunDTO) NodeRunDTO {
	if st.InputSnapshot != nil && len(st.InputSnapshot.Prompt) > 0 {
		snapshot := *st.InputSnapshot
		snapshot.Prompt = ""
		st.InputSnapshot = &snapshot
		st.SnapshotTruncated = true
	}
	if st.VideoSnapshot != nil && len(st.VideoSnapshot.Prompt) > 0 {
		snapshot := *st.VideoSnapshot
		snapshot.Prompt = ""
		st.VideoSnapshot = &snapshot
		st.SnapshotTruncated = true
	}
	// 仅遍历开头，不为百万字输出分配完整 rune 切片。
	end := 0
	for count := 0; count < 420 && end < len(st.Output); count++ {
		_, size := utf8.DecodeRuneInString(st.Output[end:])
		end += size
	}
	if end < len(st.Output) {
		st.Output = st.Output[:end]
		st.OutputTruncated = true
	}
	return st
}

func previewRun(run RunDTO) RunDTO {
	states := make(map[string]NodeRunDTO, len(run.States))
	for id, st := range run.States {
		states[id] = previewState(st)
	}
	run.States = states
	return run
}

func (s *service) GetPreview(ctx context.Context, id string) (WorkflowDetail, error) {
	return s.getPreview(ctx, id, false)
}

func (s *service) getPreview(ctx context.Context, id string, includeNodeRevisions bool) (WorkflowDetail, error) {
	detail, err := s.getWorkflow(ctx, id, includeNodeRevisions)
	for i := range detail.Workflow.Nodes {
		node := &detail.Workflow.Nodes[i]
		node.ResultHistory = append([]NodeResultDTO(nil), node.ResultHistory...)
		for j := range node.ResultHistory {
			node.ResultHistory[j].State = previewState(node.ResultHistory[j].State)
		}
	}
	if detail.LastRun != nil {
		run := previewRun(*detail.LastRun)
		detail.LastRun = &run
	}
	for i := range detail.VideoRuns {
		detail.VideoRuns[i] = previewRun(detail.VideoRuns[i])
	}
	return detail, err
}

func (s *service) archivedRun(ctx context.Context, id, runID string) (RunDTO, error) {
	if _, err := workflowUser(ctx); err != nil {
		return RunDTO{}, err
	}
	if repo, ok := s.repo.(independentRunRepository); ok && strings.HasPrefix(runID, "rn_") {
		run, err := repo.LoadIndependentRun(ctx, id, runID)
		if err == nil {
			return run, nil
		}
		if !errors.Is(err, ErrRunNotFound) && !errors.Is(err, ErrNotFound) {
			return RunDTO{}, err
		}
	}
	if repo, ok := s.repo.(definitionRepository); ok {
		return repo.LoadRun(ctx, id, runID)
	}
	runs, err := s.RunHistory(ctx, id)
	if err != nil {
		return RunDTO{}, err
	}
	for _, run := range runs {
		if run.ID == runID {
			return run, nil
		}
	}
	return RunDTO{}, ErrRunNotFound
}

func (s *service) RunPreview(ctx context.Context, id, runID string) (RunDTO, error) {
	if strings.HasPrefix(runID, "cv_") {
		run, err := s.canvasVideoRun(ctx, id, runID)
		return previewRun(run), err
	}
	run, err := s.archivedRun(ctx, id, runID)
	return previewRun(run), err
}

func (s *service) RunOutputs(ctx context.Context, id, runID string, nodes []string) (map[string]NodeRunDTO, error) {
	if strings.HasPrefix(runID, "cv_") {
		run, err := s.canvasVideoRun(ctx, id, runID)
		if err != nil {
			return nil, err
		}
		out := map[string]NodeRunDTO{}
		for _, node := range nodes {
			if st, ok := run.States[node]; ok {
				out[node] = st
			}
		}
		return out, nil
	}
	if strings.HasPrefix(runID, "br_") {
		run, err := s.browserRun(ctx, id, runID)
		if err == nil {
			out := map[string]NodeRunDTO{}
			for _, node := range nodes {
				if st, ok := run.States[node]; ok {
					out[node] = st
				}
			}
			return out, nil
		}
		if err != ErrRunNotFound {
			return nil, err
		}
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	out := map[string]NodeRunDTO{}
	s.mu.Lock()
	r := s.runs[runID]
	s.mu.Unlock()
	if r != nil && r.wfID == id && r.ownerID == u.ID {
		r.mu.Lock()
		defer r.mu.Unlock()
		for _, id := range nodes {
			if st := r.states[id]; st != nil {
				out[id] = *st
			}
		}
		return out, nil
	}
	run, err := s.archivedRun(ctx, id, runID)
	if err != nil {
		f, loadErr := s.loadDefinition(ctx, id)
		if loadErr != nil {
			return nil, loadErr
		}
		for _, nodeID := range nodes {
			for _, node := range f.Workflow.Nodes {
				if node.ID == nodeID {
					for _, result := range node.ResultHistory {
						if result.RunID == runID {
							out[nodeID] = result.State
						}
					}
				}
			}
		}
		if len(out) > 0 {
			return out, nil
		}
		return nil, err
	}
	for _, id := range nodes {
		if st, ok := run.States[id]; ok {
			out[id] = st
		}
	}
	return out, nil
}

func (s *service) RunSummaries(ctx context.Context, id string) ([]RunSummaryDTO, error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
	}
	var out []RunSummaryDTO
	if repo, ok := s.repo.(interface {
		RunSummaries(context.Context, string) ([]RunSummaryDTO, error)
	}); ok {
		var err error
		out, err = repo.RunSummaries(ctx, id)
		if err != nil {
			return nil, err
		}
	} else {
		runs, err := s.RunHistory(ctx, id)
		if err != nil {
			return nil, err
		}
		for _, run := range runs {
			out = append(out, RunSummaryDTO{ID: run.ID, Status: run.Status, StartedAt: run.StartedAt, NodeCount: len(run.States)})
		}
	}
	if repo, ok := s.repo.(independentRunRepository); ok {
		runs, err := repo.ListIndependentRuns(ctx, id)
		if err != nil {
			return nil, err
		}
		seen := map[string]bool{}
		for _, run := range out {
			seen[run.ID] = true
		}
		for _, run := range runs {
			if run.Status != "running" && !seen[run.ID] {
				out = append(out, RunSummaryDTO{ID: run.ID, Status: run.Status, StartedAt: run.StartedAt, NodeCount: len(run.States)})
				seen[run.ID] = true
			}
		}
		slices.SortStableFunc(out, func(a, b RunSummaryDTO) int { return strings.Compare(b.StartedAt, a.StartedAt) })
		if len(out) > maxRunHistory {
			out = out[:maxRunHistory]
		}
	}
	if out == nil {
		out = []RunSummaryDTO{}
	}
	return out, nil
}
