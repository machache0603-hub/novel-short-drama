package app

import (
	"context"
	"slices"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/browserhost"
)

func poolDeleteBlocked(state domain.BrowserVideoState, d domain.BrowserVideoDevice, now time.Time) string {
	if poolDeviceBusy(state, d.ID) {
		return "该账号有未结束任务（包括暂停或正在回传的任务），请先处理或由任务发起人结束等待"
	}
	if d.Hosted && now.Before(d.HostControlUntil) {
		return "请先关闭该账号的远程登录窗口"
	}
	return ""
}

func (s *service) removeBrowserPoolAccount(ctx context.Context, id string) (domain.BrowserPoolDTO, error) {
	if !browserhost.ValidID(id) {
		return domain.BrowserPoolDTO{}, browserError("账号 ID 无效")
	}
	s.browserHostMu.Lock()
	defer s.browserHostMu.Unlock()
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		s.browserMu.Unlock()
		return domain.BrowserPoolDTO{}, err
	}
	i := slices.IndexFunc(state.Devices, func(d domain.BrowserVideoDevice) bool { return d.ID == id && d.Pool != nil })
	if i < 0 {
		s.browserMu.Unlock()
		return poolDTO(state, time.Now()), nil
	}
	d := &state.Devices[i]
	if reason := poolDeleteBlocked(state, *d, time.Now()); reason != "" {
		s.browserMu.Unlock()
		return domain.BrowserPoolDTO{}, browserError(reason)
	}
	if !d.RemovalPending {
		// Revoke durably before any network call. A lost response/restart cannot
		// dispatch to this account or restore its previous credential.
		d.RemovalPending, d.Revoked, d.Pool.Enabled, d.TokenHash = true, true, false, ""
		d.CanvasCache = domain.BrowserVideoCanvasCache{Revision: d.CanvasCache.Revision + 1}
		poolSettings(&state).Revision++
		err = s.saveBrowserState(ctx, 0, state)
	}
	s.browserMu.Unlock()
	if err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	// Cleanup is retried by the supervisor reconciler. Report pending explicitly
	// if the host is unavailable; never claim cookies have already been removed.
	_ = s.finishBrowserPoolRemoval(ctx, id)
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err = s.browserVideos.Load(context.WithoutCancel(ctx), 0)
	if err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	return poolDTO(state, time.Now()), nil
}

// Caller holds browserHostMu; no network operation holds browserMu.
func (s *service) finishBrowserPoolRemoval(ctx context.Context, id string) error {
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, 0)
	s.browserMu.Unlock()
	if err != nil {
		return err
	}
	i := slices.IndexFunc(state.Devices, func(d domain.BrowserVideoDevice) bool { return d.ID == id && d.RemovalPending })
	if i < 0 {
		return nil
	}
	if state.Devices[i].Hosted {
		if s.browserHost == nil {
			return browserError("等待云端浏览器恢复后清理账号资料")
		}
		cleanupCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
		defer cancel()
		if err := s.browserHost.Call(cleanupCtx, "DELETE", "/profiles/"+id, nil, nil); err != nil {
			return err
		}
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err = s.browserVideos.Load(ctx, 0)
	if err != nil {
		return err
	}
	state.Devices = slices.DeleteFunc(state.Devices, func(d domain.BrowserVideoDevice) bool { return d.ID == id && d.RemovalPending })
	poolSettings(&state).Revision++
	return s.saveBrowserState(ctx, 0, state)
}

func (s *service) retryBrowserPoolRemovals(ctx context.Context) {
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, 0)
	s.browserMu.Unlock()
	if err != nil {
		return
	}
	for _, d := range state.Devices {
		if d.RemovalPending {
			if s.finishBrowserPoolRemoval(ctx, d.ID) != nil {
				return
			}
		}
	}
}
