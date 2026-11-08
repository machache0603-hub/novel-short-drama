package app

import (
	"context"
	"regexp"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/browserhost"
)

var hostRequestPattern = regexp.MustCompile(`^[a-zA-Z0-9-]{20,64}$`)

func (m *Module) ConfigureBrowserHost(socket, origin string) error {
	c, err := browserhost.New(socket, origin)
	if err == nil {
		m.svc.browserHost = c
	}
	return err
}

func (m *Module) StartBrowserHost(ctx context.Context) {
	if m.svc.browserHost == nil {
		return
	}
	go func() {
		t := time.NewTicker(5 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				m.svc.reconcileBrowserHost(ctx)
			}
		}
	}()
}

func (s *service) BrowserHostStatus(ctx context.Context) (browserhost.Status, error) {
	if err := browserPoolAdmin(ctx); err != nil {
		return browserhost.Status{}, err
	}
	if s.browserHost == nil {
		return browserhost.Status{Profiles: []browserhost.Profile{}}, nil
	}
	st, err := s.browserHost.Status(ctx)
	// Listing remains usable when a browser worker is offline.
	if err != nil {
		return browserhost.Status{Enabled: true, Profiles: []browserhost.Profile{}}, nil
	}
	return st, nil
}

func (s *service) CreateHostedAccount(ctx context.Context, req domain.HostedAccountRequest) (domain.HostedAccountResult, error) {
	if err := browserPoolAdmin(ctx); err != nil {
		return domain.HostedAccountResult{}, err
	}
	if s.browserHost == nil {
		return domain.HostedAccountResult{}, browserError("服务器托管服务尚未配置")
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len([]rune(req.Name)) > 40 || !hostRequestPattern.MatchString(req.RequestID) {
		return domain.HostedAccountResult{}, browserError("请填写账号名称后重试")
	}
	s.browserHostMu.Lock()
	defer s.browserHostMu.Unlock()
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		s.browserMu.Unlock()
		return domain.HostedAccountResult{}, err
	}
	for _, d := range state.Devices {
		if d.Hosted && d.HostRequestID == req.RequestID {
			s.browserMu.Unlock()
			if !d.HostProvisioned {
				err = s.provisionHosted(ctx, d.ID)
			}
			return domain.HostedAccountResult{ID: d.ID}, err
		}
	}
	if len(state.Devices) >= 100 {
		s.browserMu.Unlock()
		return domain.HostedAccountResult{}, browserError("账号池连接数量已达上限")
	}
	id := randHex(12)
	state.Devices = append(state.Devices, domain.BrowserVideoDevice{ID: id, Name: req.Name, Hosted: true, HostRequestID: req.RequestID, Pool: &domain.BrowserPoolAccount{DailyLimit: 2, Models: []string{"seedance-2.0-fast"}}})
	poolSettings(&state).Revision++
	err = s.saveBrowserState(ctx, 0, state)
	s.browserMu.Unlock()
	if err == nil {
		err = s.provisionHosted(ctx, id)
	}
	return domain.HostedAccountResult{ID: id}, err
}

// A failed provisioning operation leaves a disabled, visible account that can
// be initialized again. No cloud login state or active task is discarded.
func (s *service) provisionHosted(ctx context.Context, id string) error {
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		s.browserMu.Unlock()
		return err
	}
	i := hostDeviceIndex(state, id)
	if i < 0 || poolDeviceBusy(state, id) {
		s.browserMu.Unlock()
		return browserError("账号不存在或仍有未结束任务，无法重新初始化")
	}
	token := "bv.pool." + id + "." + randHex(32)
	state.Devices[i].TokenHash = browserHash(token)
	state.Devices[i].HostProvisioned = false
	state.Devices[i].LastSeen = time.Time{}
	err = s.saveBrowserState(ctx, 0, state)
	s.browserMu.Unlock()
	if err != nil {
		return err
	}
	err = s.browserHost.Call(ctx, "PUT", "/profiles/"+id, browserhost.Connection{Origin: s.browserHost.Origin, Token: token, DeviceID: id, Scope: "pool"}, nil)
	if err != nil {
		return browserError(err.Error())
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err = s.browserVideos.Load(ctx, 0)
	if err != nil {
		return err
	}
	i = hostDeviceIndex(state, id)
	if i < 0 {
		return browserError("账号已被移除")
	}
	state.Devices[i].HostProvisioned = true
	poolSettings(&state).Revision++
	return s.saveBrowserState(ctx, 0, state)
}

func hostDeviceIndex(state domain.BrowserVideoState, id string) int {
	return slices.IndexFunc(state.Devices, func(d domain.BrowserVideoDevice) bool { return d.ID == id && d.Hosted && !d.Revoked && d.Pool != nil })
}

func hostExecuting(state domain.BrowserVideoState, id string) bool {
	return slices.ContainsFunc(state.Jobs, func(j domain.BrowserVideoJob) bool {
		return j.DeviceID == id && !browserTerminal(j) && j.Phase != "attention" && j.Phase != "queued"
	})
}

func (s *service) HostedAccountAction(ctx context.Context, id, action string, req domain.HostedControl) (out domain.HostedControl, err error) {
	err = s.hostedAccountAction(ctx, id, action, req.SessionID, &out)
	return
}

func (s *service) hostedAccountAction(ctx context.Context, id, action, sessionID string, out *domain.HostedControl) error {
	if err := browserPoolAdmin(ctx); err != nil {
		return err
	}
	if s.browserHost == nil || !browserhost.ValidID(id) {
		return browserError("云端账号不可用")
	}
	if !slices.Contains([]string{"open", "keepalive", "close", "stop", "initialize", "doubao", "extension"}, action) {
		return browserError("云端账号操作无效")
	}
	s.browserHostMu.Lock()
	defer s.browserHostMu.Unlock()
	if action == "initialize" {
		return s.provisionHosted(ctx, id)
	}
	u, _ := workflowUser(ctx)
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		s.browserMu.Unlock()
		return err
	}
	i := hostDeviceIndex(state, id)
	if i < 0 {
		s.browserMu.Unlock()
		return browserError("云端账号不存在")
	}
	if action == "open" || action == "stop" {
		for _, d := range state.Devices {
			if d.Hosted && poolDeviceBusy(state, d.ID) && (d.ID != id || action == "stop" || hostExecuting(state, id)) {
				s.browserMu.Unlock()
				return browserError("云端浏览器仍有任务，请等待完成；暂停任务可打开原账号检查")
			}
		}
		for n := range state.Devices {
			if state.Devices[n].Hosted {
				state.Devices[n].HostSwitchUntil = time.Now().Add(90 * time.Second)
			}
		}
		if action == "open" {
			state.Devices[i].HostControlUntil = time.Now().Add(100 * time.Second)
		}
		err = s.saveBrowserState(ctx, 0, state)
	}
	s.browserMu.Unlock()
	if err != nil {
		return err
	}
	callErr := s.browserHost.Call(ctx, "POST", "/profiles/"+id+"/"+action, map[string]any{"owner": u.ID, "sessionId": sessionID}, out)
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err = s.browserVideos.Load(context.WithoutCancel(ctx), 0)
	if err != nil {
		return err
	}
	for n := range state.Devices {
		d := &state.Devices[n]
		if d.Hosted && (action == "open" || action == "stop") {
			d.HostSwitchUntil = time.Time{}
			if callErr == nil && (action == "stop" && d.ID == id || action == "open" && d.ID != id) {
				d.LastSeen = time.Time{}
			}
		}
		if d.ID == id && callErr == nil {
			switch action {
			case "open", "keepalive":
				d.HostControlUntil = time.Now().Add(100 * time.Second)
			case "close", "stop":
				d.HostControlUntil = time.Time{}
			}
		}
	}
	err = s.saveBrowserState(context.WithoutCancel(ctx), 0, state)
	if callErr != nil {
		return browserError(callErr.Error())
	}
	return err
}

// Used by the HTTP adapter only; no supervisor socket or credentials are
// serialized to the browser. Every WebSocket handshake rechecks admin access.
func (s *service) BrowserHostDesktop(ctx context.Context, id string) (*browserhost.Client, int64, error) {
	if err := browserPoolAdmin(ctx); err != nil {
		return nil, 0, err
	}
	if s.browserHost == nil || !browserhost.ValidID(id) {
		return nil, 0, browserError("云端账号不可用")
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		return nil, 0, err
	}
	i := hostDeviceIndex(state, id)
	if i < 0 || !time.Now().Before(state.Devices[i].HostControlUntil) {
		return nil, 0, browserError("登录窗口已关闭，请重新打开")
	}
	u, _ := workflowUser(ctx)
	return s.browserHost, u.ID, nil
}

// Pending tasks pin their original browser, including paused/uncertain jobs.
// Only idle browsers can be rotated, so a crash cannot duplicate generation.
func desiredHosted(state domain.BrowserVideoState, now time.Time) string {
	for _, j := range state.Jobs {
		if j.DeviceID != "" && !browserTerminal(j) && hostDeviceIndex(state, j.DeviceID) >= 0 {
			return j.DeviceID
		}
	}
	if state.Pool == nil || !state.Pool.Enabled {
		return ""
	}
	devices := slices.Clone(state.Devices)
	slices.SortStableFunc(devices, func(a, b domain.BrowserVideoDevice) int {
		if a.Pool != nil && b.Pool != nil && a.Pool.Priority != b.Pool.Priority {
			return a.Pool.Priority - b.Pool.Priority
		}
		return strings.Compare(a.ID, b.ID)
	})
	for _, j := range state.Jobs {
		if j.Phase != "queued" || j.DeviceID != "" {
			continue
		}
		for _, d := range devices {
			if !d.Hosted || !d.HostProvisioned || d.Revoked || d.Pool == nil || !d.Pool.Enabled || poolBlocked(*d.Pool, now) || now.Before(d.HostControlUntil) || !slices.Contains(d.Pool.Models, j.Model) || poolSubmitted(*d.Pool, now) >= d.Pool.DailyLimit {
				continue
			}
			return d.ID
		}
	}
	return ""
}

func (s *service) reconcileBrowserHost(ctx context.Context) {
	s.browserHostMu.Lock()
	defer s.browserHostMu.Unlock()
	st, err := s.browserHost.Status(ctx)
	if err != nil || !st.Ready {
		return
	}
	for _, p := range st.Profiles {
		if p.ControlUntil > time.Now().UnixMilli() {
			return
		}
	}
	s.browserMu.Lock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		s.browserMu.Unlock()
		return
	}
	id := desiredHosted(state, time.Now())
	var orphanIDs []string
	for _, p := range st.Profiles {
		if hostDeviceIndex(state, p.ID) < 0 {
			orphanIDs = append(orphanIDs, p.ID)
		}
	}
	if id != "" {
		for _, p := range st.Profiles {
			if p.ID == id && p.State == "running" {
				id = ""
			}
		}
	}
	if id != "" {
		for n := range state.Devices {
			if state.Devices[n].Hosted {
				state.Devices[n].HostSwitchUntil = time.Now().Add(90 * time.Second)
			}
		}
		err = s.saveBrowserState(ctx, 0, state)
	}
	s.browserMu.Unlock()
	if err != nil {
		return
	}
	for _, orphan := range orphanIDs {
		_ = s.browserHost.Call(ctx, "DELETE", "/profiles/"+orphan, nil, nil)
	}
	if id == "" {
		return
	}
	err = s.browserHost.Call(ctx, "POST", "/profiles/"+id+"/start", nil, nil)
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, e := s.browserVideos.Load(context.WithoutCancel(ctx), 0)
	if e != nil {
		return
	}
	for n := range state.Devices {
		if state.Devices[n].Hosted {
			state.Devices[n].HostSwitchUntil = time.Time{}
			if err == nil && state.Devices[n].ID != id {
				state.Devices[n].LastSeen = time.Time{}
			}
		}
	}
	_ = s.saveBrowserState(context.WithoutCancel(ctx), 0, state)
}
