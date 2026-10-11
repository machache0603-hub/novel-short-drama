package app

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"context"
)

// Edit the existing result identity; generation metadata and original run logs remain intact.
func (s *service) applyResultTextEdits(ctx context.Context, id string, req *SaveReq) error {
	if len(req.ResultEdits) == 0 {
		return nil
	}
	if ctxutil.IsReadOnly(ctx) {
		return ErrUnauthorized
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, r := range s.runs {
		if r.wfID == id && r.ownerID == u.ID {
			r.mu.Lock()
			running := r.status == "running"
			r.mu.Unlock()
			if running {
				return ErrAlreadyRun
			}
		}
	}
	// Clone preserved server slices before modifying them, including in-memory repositories.
	for i := range req.Nodes {
		req.Nodes[i].ResultHistory = append([]NodeResultDTO(nil), req.Nodes[i].ResultHistory...)
	}
	for _, edit := range req.ResultEdits {
		found := false
		for i := range req.Nodes {
			n := &req.Nodes[i]
			if n.ID != edit.NodeID {
				continue
			}
			for _, result := range n.ResultHistory {
				if result.ID != edit.ResultID {
					continue
				}
				if result.State.Status != "done" || result.State.OutputAssetID != "" || result.State.OutputTruncated {
					return ErrNoReusableRun
				}
				if result.State.Output != edit.Before && result.State.Output != edit.Output {
					return errs.Conflict(60024, "结果已被其他操作修改，请重新打开画布后再编辑")
				}
				found = true
			}
			if found {
				n.ResultCurrentID = edit.ResultID
			}
		}
		if !found {
			return ErrRunNotFound
		}
		// An adopted result shares the same identity, so all references see the edited text.
		for i := range req.Nodes {
			for j := range req.Nodes[i].ResultHistory {
				result := &req.Nodes[i].ResultHistory[j]
				if result.ID == edit.ResultID {
					result.State.Output = edit.Output
					result.State.OutputTruncated = false
				}
			}
		}
	}
	return nil
}
