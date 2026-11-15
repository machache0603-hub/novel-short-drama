package app

import (
	"context"
	"strings"

	"backend/internal/modules/workflow/domain"
)

type RunUpdateDTO = domain.RunUpdateDTO

// touch 必须在运行锁内调用；输出字符串保持不可变，不复制长正文。
func (r *liveRun) touch(id string) {
	r.version++
	if r.stateVersions == nil {
		r.stateVersions = map[string]uint64{}
	}
	r.stateVersions[id] = r.version
}

func (s *service) RunUpdates(ctx context.Context, id, runID string, since uint64) (RunUpdateDTO, error) {
	if strings.HasPrefix(runID, "cv_") {
		run, err := s.canvasVideoRun(ctx, id, runID)
		if err != nil {
			return RunUpdateDTO{}, err
		}
		return browserRunUpdate(run, since), nil
	}
	if strings.HasPrefix(runID, "br_") {
		run, err := s.browserRun(ctx, id, runID)
		if err != nil {
			return RunUpdateDTO{}, err
		}
		return browserRunUpdate(run, since), nil
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return RunUpdateDTO{}, err
	}
	s.mu.Lock()
	r := s.runs[runID]
	s.mu.Unlock()
	if r == nil || r.wfID != id || r.ownerID != u.ID {
		if r != nil {
			return RunUpdateDTO{}, ErrRunNotFound
		}
		if repo, ok := s.repo.(independentRunRepository); ok {
			run, err := repo.LoadIndependentRun(ctx, id, runID)
			if err != nil {
				return RunUpdateDTO{}, err
			}
			return browserRunUpdate(orphanedIndependentRun(run), since), nil
		}
		return RunUpdateDTO{}, ErrRunNotFound
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	reset := since == 0 || since > r.version
	if reset {
		since = 0
	}
	dto := RunUpdateDTO{ID: runID, Version: r.version, Reset: reset, Status: r.status,
		States: map[string]NodeRunDTO{}, Logs: []LogEntry{}}
	for id, st := range r.states {
		if reset || r.stateVersions[id] > since {
			dto.States[id] = previewState(*st)
		}
	}
	return dto, nil
}
