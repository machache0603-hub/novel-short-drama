package app

import (
	"context"
	"strings"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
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

func (s *service) RunUpdates(ctx context.Context, id, runID string, since uint64, offset int) (RunUpdateDTO, error) {
	if strings.HasPrefix(runID, "br_") {
		run, err := s.browserRun(ctx, id, runID)
		if err != nil {
			return RunUpdateDTO{}, err
		}
		for key, state := range run.States {
			run.States[key] = previewState(state)
		}
		return RunUpdateDTO{ID: runID, Version: since + 1, Reset: true, Status: run.Status, States: run.States, Logs: run.Logs, LogOffset: len(run.Logs)}, nil
	}
	if offset < 0 {
		return RunUpdateDTO{}, errs.InvalidParam(60001, "无效的运行游标")
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return RunUpdateDTO{}, err
	}
	s.mu.Lock()
	r := s.runs[runID]
	s.mu.Unlock()
	if r == nil || r.wfID != id || r.ownerID != u.ID {
		return RunUpdateDTO{}, ErrRunNotFound
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	reset := since == 0 || since > r.version || offset > len(r.logs)
	if reset {
		since, offset = 0, 0
	}
	dto := RunUpdateDTO{ID: runID, Version: r.version, Reset: reset, Status: r.status,
		States: map[string]NodeRunDTO{}, Logs: append([]LogEntry{}, r.logs[offset:]...), LogOffset: len(r.logs)}
	for id, st := range r.states {
		if reset || r.stateVersions[id] > since {
			dto.States[id] = previewState(*st)
		}
	}
	if reset || since != r.version {
	}
	return dto, nil
}
