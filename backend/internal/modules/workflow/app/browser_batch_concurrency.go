package app

import (
	"context"
	"strconv"
	"time"

	"backend/internal/modules/workflow/domain"
)

const browserPrepareLeaseSeconds int64 = 120

type browserPrepareLease struct{ until int64 }

func browserPrepareLimit(state domain.BrowserVideoState) int {
	if state.Pool != nil && state.Pool.PrepareConcurrency >= 1 && state.Pool.PrepareConcurrency <= 100 {
		return state.Pool.PrepareConcurrency
	}
	return 30
}

func prepareLeaseKey(owner int64, id string) string { return strconv.FormatInt(owner, 10) + ":" + id }

// 调用者持有 browserMu；持久租约在重启后恢复，失联工作端不能无限占住准备槽。
func (s *service) initBrowserPrepareLeases(ctx context.Context) error {
	if s.browserPrepareInitialized {
		return nil
	}
	states, err := s.browserVideos.List(ctx)
	if err != nil {
		return err
	}
	s.browserPrepareLeases = map[string]browserPrepareLease{}
	s.browserPrepareInitialized = true
	for owner, state := range states {
		s.syncBrowserPrepareLeases(owner, state)
	}
	return nil
}

func (s *service) syncBrowserPrepareLeases(owner int64, state domain.BrowserVideoState) {
	if !s.browserPrepareInitialized {
		return
	}
	now := time.Now().Unix()
	for key, lease := range s.browserPrepareLeases {
		if lease.until <= now {
			delete(s.browserPrepareLeases, key)
		}
	}
	for _, job := range state.Jobs {
		key := prepareLeaseKey(owner, job.ID)
		if job.Batch != nil && job.Batch.SubmitAll && batchPreparationEligible(job) && job.Batch.PrepareUntil > now {
			s.browserPrepareLeases[key] = browserPrepareLease{job.Batch.PrepareUntil}
		} else {
			delete(s.browserPrepareLeases, key)
		}
	}
}

func (s *service) wholePreparationLimit(ctx context.Context, owner int64, state domain.BrowserVideoState) (int, error) {
	if owner == 0 {
		return browserPrepareLimit(state), nil
	}
	settings, err := s.browserVideos.Load(ctx, 0)
	return browserPrepareLimit(settings), err
}

func (s *service) claimWholePreparation(ctx context.Context, state *domain.BrowserVideoState, owner int64, device string, selected int) (int, error) {
	if err := s.initBrowserPrepareLeases(ctx); err != nil {
		return -1, err
	}
	limit, err := s.wholePreparationLimit(ctx, owner, *state)
	if err != nil {
		return -1, err
	}
	s.syncBrowserPrepareLeases(owner, *state)
	job, now := state.Jobs[selected], time.Now().Unix()
	anchored := false
	for _, other := range state.Jobs {
		if browserBatchSame(job, other) && other.DeviceID == device && validBrowserTarget(other.Target) {
			anchored = true
		}
	}
	indices := []int{selected}
	if anchored {
		for i := range state.Jobs {
			if i != selected {
				indices = append(indices, i)
			}
		}
	}
	granted := -1
	for _, i := range indices {
		j := &state.Jobs[i]
		if !browserBatchSame(job, *j) || j.Batch.Command != "prepare" || j.SubmissionStarted || j.SessionURL != "" || j.Phase != "queued" && j.Phase != "preparing" {
			continue
		}
		if j.DeviceID != device {
			if owner != 0 || j.DeviceID != "" || batchPoolPreparationCandidate(*state, *j, time.Now(), true, 100) != device {
				continue
			}
		}
		key := prepareLeaseKey(owner, j.ID)
		_, owned := s.browserPrepareLeases[key]
		if !owned && len(s.browserPrepareLeases) >= limit {
			continue
		}
		if j.Phase == "queued" {
			if owner == 0 {
				j.DeviceID = device
				j.Attempt++
			}
			j.Phase = "preparing"
			if len(j.PromptParts) > 0 {
				j.ReferenceMode = "canvas-v1"
			}
			st := j.Run.States[j.NodeID]
			st.Status, st.VideoProgress = "running", browserVideoProgress("preparing", nil)
			j.Run.States[j.NodeID] = st
			j.Revision++
		}
		j.Batch.PrepareUntil, j.Batch.PrepareLimit = now+browserPrepareLeaseSeconds, limit
		s.browserPrepareLeases[key] = browserPrepareLease{j.Batch.PrepareUntil}
		if granted < 0 || i == selected {
			granted = i
		}
	}
	return granted, nil
}

func wholePreparationPeers(state domain.BrowserVideoState, job domain.BrowserVideoJob, device string) []domain.BrowserPreparationPeer {
	peers := []domain.BrowserPreparationPeer{}
	for _, j := range state.Jobs {
		if browserBatchSame(job, j) && j.DeviceID == device && j.Phase == "preparing" && j.Batch.Command == job.Batch.Command && !j.SubmissionStarted && (j.Batch.Command != "prepare" || j.Batch.PrepareUntil > time.Now().Unix()) {
			peers = append(peers, domain.BrowserPreparationPeer{ID: j.ID, Attempt: j.Attempt})
		}
	}
	return peers
}
