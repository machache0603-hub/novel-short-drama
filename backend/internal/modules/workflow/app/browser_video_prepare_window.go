package app

import (
	"backend/internal/modules/workflow/domain"
	"slices"
	"time"
)

const browserPreparationWindow = 3

func batchPreparationEligible(j domain.BrowserVideoJob) bool {
	return j.Batch != nil && j.Batch.Command == "prepare" && j.Phase == "preparing" && j.RetryOf == "" && !j.SubmissionStarted && j.SessionURL == ""
}

// Only fan out after an original node pins this account's canvas. Discovery and
// unknown creation remain single-owner operations; old workers keep one claim.
func claimBatchPreparationWindow(state *domain.BrowserVideoState, owner int64, device string, selected int) {
	job := state.Jobs[selected]
	if !batchPreparationEligible(job) {
		return
	}
	count, anchored := 0, false
	for _, other := range state.Jobs {
		if !browserBatchSame(job, other) || other.DeviceID != device {
			continue
		}
		anchored = anchored || validBrowserTarget(other.Target)
		if batchPreparationEligible(other) {
			count++
		}
	}
	if !anchored {
		return
	}
	indices := make([]int, 0)
	for i, other := range state.Jobs {
		if browserBatchSame(job, other) && other.Phase == "queued" && other.Batch.Command == "prepare" && other.RetryOf == "" && !other.SubmissionStarted && other.SessionURL == "" {
			indices = append(indices, i)
		}
	}
	slices.SortStableFunc(indices, func(a, b int) int { return state.Jobs[a].Batch.Order - state.Jobs[b].Batch.Order })
	for _, i := range indices {
		if count >= browserPreparationWindow {
			break
		}
		j := &state.Jobs[i]
		if owner == 0 {
			if j.DeviceID != "" && j.DeviceID != device || batchPoolPreparationCandidate(*state, *j, time.Now(), true, browserPreparationWindow) != device {
				continue
			}
			j.DeviceID = device
			j.Attempt++
		} else if j.DeviceID != device {
			continue
		}
		j.Phase = "preparing"
		if len(j.References) > 0 && len(j.PromptParts) > 0 {
			j.ReferenceMode = "canvas-v1"
		}
		st := j.Run.States[j.NodeID]
		st.Status, st.VideoProgress = "running", browserVideoProgress("preparing", nil)
		j.Run.States[j.NodeID] = st
		j.Revision++
		count++
	}
}

func batchPreparationPeers(state domain.BrowserVideoState, job domain.BrowserVideoJob, device string) []domain.BrowserPreparationPeer {
	if !batchPreparationEligible(job) {
		return nil
	}
	jobs, anchored := []domain.BrowserVideoJob{}, false
	for _, other := range state.Jobs {
		if browserBatchSame(job, other) && other.DeviceID == device {
			anchored = anchored || validBrowserTarget(other.Target)
			if batchPreparationEligible(other) {
				jobs = append(jobs, other)
			}
		}
	}
	if !anchored || len(jobs) > browserPreparationWindow {
		return nil
	}
	slices.SortStableFunc(jobs, func(a, b domain.BrowserVideoJob) int { return a.Batch.Order - b.Batch.Order })
	ids := make([]domain.BrowserPreparationPeer, 0, len(jobs))
	for _, other := range jobs {
		ids = append(ids, domain.BrowserPreparationPeer{ID: other.ID, Attempt: other.Attempt})
	}
	return ids
}
