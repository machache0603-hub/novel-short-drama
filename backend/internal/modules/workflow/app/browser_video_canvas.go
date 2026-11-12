package app

import (
	"context"
	"regexp"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

var browserCanvasURL = regexp.MustCompile(`^https://www\.doubao\.com/chat/[0-9]{1,64}$`)

// The worker can update only its own connection's cache while preparing an
// assigned job. CAS prevents stale tabs from overwriting a newer selection.
func (s *service) UpdateBrowserCanvas(ctx context.Context, token string, req domain.BrowserVideoCanvasUpdate) (domain.BrowserVideoCanvasCache, error) {
	var empty domain.BrowserVideoCanvasCache
	if ctxutil.IsReadOnly(ctx) {
		return empty, ErrUnauthorized
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	owner, device, state, err := s.browserAuth(ctx, token)
	if err != nil {
		return empty, err
	}
	i := browserJobIndex(state, req.JobID, device)
	if i < 0 || !validPoolAttempt(ctx, state.Jobs[i]) {
		return empty, ErrUnauthorized
	}
	j := state.Jobs[i]
	if (j.Phase != "preparing" && j.Phase != "attention") || j.SubmissionStarted || j.SessionURL != "" {
		return empty, browserError("仅可在任务准备期间更新画布记录")
	}
	if req.URL != "" && !browserCanvasURL.MatchString(req.URL) {
		return empty, browserError("画布网址无效，请重新检查任务页面")
	}
	for i := range state.Devices {
		d := &state.Devices[i]
		if d.ID != device {
			continue
		}
		// Repeating a successful write after a lost response is harmless.
		if d.CanvasCache.URL == req.URL {
			return d.CanvasCache, nil
		}
		if d.CanvasCache.Revision != req.ExpectedRevision {
			return empty, browserError("画布记录已更新，请重新同步任务")
		}
		if validBrowserTarget(j.Target) {
			return empty, browserError("任务已绑定原视频节点，请继续核对原画布")
		}
		for _, peer := range state.Jobs {
			if peer.DeviceID == device && browserBatchSame(j, peer) && (validBrowserTarget(peer.Target) || peer.SubmissionStarted || peer.SessionURL != "") {
				return empty, browserError("同批任务已绑定原画布，请保留原节点继续核对")
			}
		}
		d.CanvasCache = domain.BrowserVideoCanvasCache{URL: req.URL, Revision: d.CanvasCache.Revision + 1, UpdatedAt: time.Now().UTC().Format(time.RFC3339)}
		if err := s.saveBrowserState(ctx, owner, state); err != nil {
			return empty, err
		}
		return d.CanvasCache, nil
	}
	return empty, ErrUnauthorized
}
