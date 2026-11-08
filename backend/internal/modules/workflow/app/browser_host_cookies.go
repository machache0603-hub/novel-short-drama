package app

import (
	"context"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/browserhost"
)

func hostedSessionUsable(d domain.BrowserVideoDevice, now time.Time) bool {
	return d.Hosted && d.HostProvisioned && d.HostSession.Status == "valid" && d.HostSession.CheckedAt > 0 && now.Sub(time.UnixMilli(d.HostSession.CheckedAt)) < 35*time.Minute
}

func syncHostedSession(d *domain.BrowserVideoDevice, session domain.HostedSession) {
	newCheck := session.CheckedAt > d.HostSession.CheckedAt
	if d.HostLoginInvalidAt > session.CheckedAt && session.Status != "checking" {
		session.Status = d.HostSession.Status
		session.CheckRequested = true
	}
	if d.HostSession.Revision != session.Revision {
		d.CanvasCache = domain.BrowserVideoCanvasCache{Revision: d.CanvasCache.Revision + 1}
		d.LastSeen = time.Time{}
	}
	d.HostSession = session
	if d.Pool != nil && newCheck && session.Status == "valid" && (d.Pool.BlockedReason == "login" || d.Pool.BlockedReason == "verification") {
		d.Pool.BlockedReason, d.Pool.BlockedUntil = "", ""
	}
}

// Cookie 原文仅传递给本机托管服务，业务数据库和账号列表只保存摘要。
func (s *service) ImportHostedCookies(ctx context.Context, req domain.HostedCookieImports) ([]domain.HostedCookieResult, error) {
	if err := browserPoolAdmin(ctx); err != nil {
		return nil, err
	}
	if s.browserHost == nil {
		return nil, browserError("服务器托管服务尚未配置")
	}
	if len(req.Accounts) < 1 || len(req.Accounts) > 20 {
		return nil, browserError("每次导入 1～20 个账号")
	}
	out := make([]domain.HostedCookieResult, 0, len(req.Accounts))
	for index, item := range req.Accounts {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		item.Name = strings.TrimSpace(item.Name)
		result := domain.HostedCookieResult{Index: index, ID: item.ID, Name: item.Name}
		if len(item.Cookies) == 0 || len(item.Cookies) > 256*1024 || !hostRequestPattern.MatchString(item.RequestID) || item.ID != "" && !browserhost.ValidID(item.ID) || item.ID == "" && (item.Name == "" || len([]rune(item.Name)) > 40) {
			result.Error = "请填写账号名称和有效 Cookie；单账号不超过 256 KiB"
		} else {
			func() {
				s.browserHostMu.Lock()
				defer s.browserHostMu.Unlock()
				result.ID, result.Session, result.Error = s.importHostedCookieLocked(ctx, item)
			}()
		}
		out = append(out, result)
	}
	return out, nil
}

func (s *service) importHostedCookieLocked(ctx context.Context, item domain.HostedCookieImport) (string, domain.HostedSession, string) {
	id := item.ID
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err == nil && id == "" {
		for _, d := range state.Devices {
			if d.Hosted && d.HostRequestID == item.RequestID {
				id = d.ID
				break
			}
		}
	}
	if err == nil && id != "" {
		i := hostDeviceIndex(state, id)
		if i < 0 || poolDeviceBusy(state, id) || time.Now().Before(state.Devices[i].HostControlUntil) {
			err = browserError("账号不存在、正在管理或有未结束任务；请先关闭登录窗口并处理原任务")
		}
	}
	s.browserMu.Unlock()
	if err != nil {
		return id, domain.HostedSession{}, "账号当前无法更新，请关闭登录窗口并确认没有未结束任务"
	}
	if err = s.browserHost.Call(ctx, "POST", "/cookies/validate", map[string]any{"cookies": item.Cookies, "id": id}, nil); err != nil {
		return id, domain.HostedSession{}, err.Error()
	}
	if id == "" {
		created, e := s.createHostedAccountLocked(ctx, domain.HostedAccountRequest{Name: item.Name, RequestID: item.RequestID})
		id = created.ID
		if e != nil {
			return id, domain.HostedSession{}, "账号初始化失败，可在列表中重新初始化后导入"
		}
	} else if i := hostDeviceIndex(state, id); i >= 0 && !state.Devices[i].HostProvisioned {
		if err = s.provisionHosted(ctx, id); err != nil {
			return id, domain.HostedSession{}, "账号初始化尚未完成，请重新初始化后重试导入"
		}
	}
	// 在网络请求前持久化派发屏障，响应丢失也不允许旧会话领取新任务。
	s.browserMu.Lock()
	state, err = s.browserVideos.Load(ctx, 0)
	if err == nil {
		i := hostDeviceIndex(state, id)
		if i < 0 || poolDeviceBusy(state, id) {
			err = browserError("账号状态已变化，请重试")
		} else {
			state.Devices[i].HostSession.Status = "unchecked"
			state.Devices[i].LastSeen = time.Time{}
			err = s.saveBrowserState(ctx, 0, state)
		}
	}
	s.browserMu.Unlock()
	if err != nil {
		return id, domain.HostedSession{}, "账号状态保存失败，请重试"
	}
	var result struct {
		Session domain.HostedSession `json:"session"`
	}
	err = s.browserHost.Call(ctx, "PUT", "/profiles/"+id+"/cookies", map[string]any{"cookies": item.Cookies, "revision": item.Revision, "requestId": item.RequestID}, &result)
	if err != nil {
		return id, domain.HostedSession{}, err.Error()
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err = s.browserVideos.Load(context.WithoutCancel(ctx), 0)
	if err == nil {
		i := hostDeviceIndex(state, id)
		if i >= 0 {
			syncHostedSession(&state.Devices[i], result.Session)
			poolSettings(&state).Revision++
			err = s.saveBrowserState(context.WithoutCancel(ctx), 0, state)
		}
	}
	if err != nil {
		return id, result.Session, "Cookie 已保存，账号状态稍后自动同步，请勿重复新建账号"
	}
	return id, result.Session, ""
}

// 只有明确点击“编辑 Cookie”的可写管理员才能读取；列表接口永不携带此数据。
func (s *service) ReadHostedCookies(ctx context.Context, id string) (browserhost.Cookies, error) {
	if err := browserPoolAdmin(ctx); err != nil {
		return browserhost.Cookies{}, err
	}
	if s.browserHost == nil || !browserhost.ValidID(id) {
		return browserhost.Cookies{}, browserError("云端账号不可用")
	}
	s.browserHostMu.Lock()
	defer s.browserHostMu.Unlock()
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, 0)
	valid := err == nil && hostDeviceIndex(state, id) >= 0
	s.browserMu.Unlock()
	if !valid {
		return browserhost.Cookies{}, browserError("云端账号不存在")
	}
	var result browserhost.Cookies
	if err = s.browserHost.Call(ctx, "GET", "/profiles/"+id+"/cookies", nil, &result); err != nil {
		return result, browserError(err.Error())
	}
	return result, nil
}
