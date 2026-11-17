package app

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/rating"
)

const browserPoolDevice = "pool"

func browserJobOwner(storeOwner int64, j domain.BrowserVideoJob) int64 {
	if j.Pool {
		return j.OwnerID
	}
	return storeOwner
}

func browserPoolAdmin(ctx context.Context) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	if u.Role != "admin" || ctxutil.IsReadOnly(ctx) {
		return errs.Forbidden(10003, "仅管理员可管理网站豆包账号池")
	}
	return nil
}

func poolSettings(state *domain.BrowserVideoState) *domain.BrowserPoolSettings {
	if state.Pool == nil {
		state.Pool = &domain.BrowserPoolSettings{Concurrency: 1, Prices: map[string]string{}}
	}
	if state.Pool.PrepareConcurrency == 0 {
		state.Pool.PrepareConcurrency = 30
	}
	return state.Pool
}

func poolCalendar(now time.Time) (string, time.Time) {
	// 提交统计与豆包明确报额度用完后的冷却期按北京时间自然日计算。
	local := now.In(time.FixedZone("Asia/Shanghai", 8*60*60))
	return local.Format("2006-01-02"), time.Date(local.Year(), local.Month(), local.Day()+1, 0, 0, 0, 0, local.Location())
}

func poolSubmitted(a domain.BrowserPoolAccount, now time.Time) int {
	day, _ := poolCalendar(now)
	if a.Day != day {
		return 0
	}
	return a.Submitted
}

func poolReserved(state domain.BrowserVideoState, device string) int {
	n := 0
	for _, j := range state.Jobs {
		if j.DeviceID == device && !browserTerminal(j) && !j.SubmissionStarted && j.Phase != "queued" {
			n++
		}
	}
	return n
}

func poolBlocked(a domain.BrowserPoolAccount, now time.Time) bool {
	if a.BlockedReason == "" {
		return false
	}
	until, err := time.Parse(time.RFC3339, a.BlockedUntil)
	return err != nil || now.Before(until)
}

func poolOnline(d domain.BrowserVideoDevice, now time.Time) bool {
	return !d.LastSeen.IsZero() && now.Sub(d.LastSeen) < 90*time.Second
}

func poolDeviceBusy(state domain.BrowserVideoState, device string) bool {
	return slices.ContainsFunc(state.Jobs, func(j domain.BrowserVideoJob) bool { return j.DeviceID == device && browserPending(j) })
}

// 所有选取与名额预占均在 browserMu 内完成，并和任务一起原子持久化。
func poolCandidate(state domain.BrowserVideoState, model string, now time.Time) string {
	active := 0
	for _, j := range state.Jobs {
		if !browserTerminal(j) && j.Phase != "queued" && j.Phase != "attention" {
			active++
		}
	}
	if state.Pool == nil || active >= max(1, state.Pool.Concurrency) {
		return ""
	}
	devices := slices.Clone(state.Devices)
	slices.SortStableFunc(devices, func(a, b domain.BrowserVideoDevice) int {
		if a.Pool != nil && b.Pool != nil && a.Pool.Priority != b.Pool.Priority {
			return a.Pool.Priority - b.Pool.Priority
		}
		return strings.Compare(a.ID, b.ID)
	})
	for _, d := range devices {
		a := d.Pool
		if a == nil || !a.Enabled || d.Revoked || !hostedSessionUsable(d, now) || now.Before(d.HostControlUntil) || now.Before(d.HostSwitchUntil) || !poolOnline(d, now) || poolBlocked(*a, now) || !slices.Contains(a.Models, model) || poolDeviceBusy(state, d.ID) {
			continue
		}
		return d.ID
	}
	return ""
}

func poolJobCandidate(state domain.BrowserVideoState, job domain.BrowserVideoJob, now time.Time) string {
	if job.Batch != nil {
		return batchPoolCandidate(state, job, now, true)
	}
	if job.RetryOf == "" {
		return poolCandidate(state, job.Model, now)
	}
	// Ignore this queued reservation when checking whether its pinned account
	// is busy, while retaining every other job and the global concurrency limit.
	state.Jobs = slices.DeleteFunc(slices.Clone(state.Jobs), func(j domain.BrowserVideoJob) bool { return j.ID == job.ID })
	state.Devices = slices.DeleteFunc(slices.Clone(state.Devices), func(d domain.BrowserVideoDevice) bool { return d.ID != job.DeviceID })
	return poolCandidate(state, job.Model, now)
}

func poolDTO(state domain.BrowserVideoState, now time.Time) domain.BrowserPoolDTO {
	_, reset := poolCalendar(now)
	out := domain.BrowserPoolDTO{BrowserPoolSettings: *poolSettings(&state), Timezone: "Asia/Shanghai", NextReset: reset.Format(time.RFC3339), Accounts: []domain.BrowserPoolAccountDTO{}}
	for _, d := range state.Devices {
		if d.Pool == nil || d.Revoked && !d.RemovalPending {
			continue
		}
		a := *d.Pool
		a.Submitted = poolSubmitted(a, now)
		quotaStatus := "unknown"
		if a.BlockedReason == "quota_exhausted" {
			quotaStatus = "recheck"
			if poolBlocked(a, now) {
				quotaStatus = "exhausted"
			}
		}
		reserved := poolReserved(state, d.ID)
		status := "可用"
		switch {
		case !a.Enabled:
			status = "已停用"
		case poolBlocked(a, now):
			status = "需要处理"
		case !poolOnline(d, now):
			status = "浏览器离线"
		case poolDeviceBusy(state, d.ID):
			status = "任务处理中"
		case a.BlockedReason == "quota_exhausted":
			status = "等待重新核验额度"
		}
		if !d.Hosted {
			status = "旧电脑连接（不再派发新任务）"
		} else if !d.HostProvisioned {
			status = "待初始化"
		} else if now.Before(d.HostControlUntil) {
			status = "管理员正在登录 / 检查"
		} else if !hostedSessionUsable(d, now) {
			status = "等待登录状态核验"
		} else if !poolOnline(d, now) && a.Enabled && !poolBlocked(a, now) {
			status = "按需启动"
		}
		if d.RemovalPending {
			status = "正在删除，等待清理服务器登录资料"
		}
		out.Accounts = append(out.Accounts, domain.BrowserPoolAccountDTO{RemovalPending: d.RemovalPending, DeleteBlockedReason: poolDeleteBlocked(state, d, now), HostSession: d.HostSession, Hosted: d.Hosted, HostProvisioned: d.HostProvisioned, ID: d.ID, Name: d.Name, LastSeen: d.LastSeen, Online: poolOnline(d, now), Status: status, Reserved: reserved, Remaining: -1, QuotaStatus: quotaStatus, CanvasCache: d.CanvasCache, BrowserPoolAccount: a})
	}
	for _, j := range state.Jobs {
		if j.Phase == "queued" {
			out.Queued++
		} else if browserPending(j) {
			out.Active++
		}
	}
	return out
}

func (s *service) BrowserPool(ctx context.Context) (domain.BrowserPoolDTO, error) {
	if err := browserPoolAdmin(ctx); err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	now := time.Now()
	out := poolDTO(state, now)
	s.attachPoolPrices(ctx, state, &out)
	s.browserPoolStatistics(ctx, state, now, &out)
	return out, nil
}

func validPoolPrice(value string) bool {
	if value == "" {
		return false
	}
	p := modelPrice{Mode: "per_request", UnitPrice: value}
	return p.Validate("per_request") == nil && strings.Trim(value, "0.") != ""
}

func (s *service) SaveBrowserPool(ctx context.Context, req domain.BrowserPoolSettings) (domain.BrowserPoolDTO, error) {
	if err := browserPoolAdmin(ctx); err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	if req.Concurrency < 1 || req.Concurrency > 16 {
		return domain.BrowserPoolDTO{}, browserError("账号池同时生成数须为 1–16")
	}
	if req.PrepareConcurrency < 0 || req.PrepareConcurrency > 100 {
		return domain.BrowserPoolDTO{}, browserError("转发准备并发上限须为 1–100")
	}
	for model, price := range req.Prices {
		if (model != "seedance-2.0" && model != "seedance-2.0-fast") || price != "" && !validPoolPrice(price) {
			return domain.BrowserPoolDTO{}, browserError("请填写有效的按次售价（大于 0，最多六位小数）")
		}
	}
	if req.Enabled {
		_, one := s.freezePoolPrice(ctx, "seedance-2.0", req.Prices["seedance-2.0"])
		_, fast := s.freezePoolPrice(ctx, "seedance-2.0-fast", req.Prices["seedance-2.0-fast"])
		if one != nil && fast != nil {
			return domain.BrowserPoolDTO{}, browserError("启用前请至少发布一个型号的有效售价")
		}
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	if poolSettings(&state).Revision != req.Revision {
		return domain.BrowserPoolDTO{}, browserError("账号池设置已变化，请重新加载后保存")
	}
	// 旧管理端未传该字段时保留现值，不覆盖新版设置。
	if req.PrepareConcurrency == 0 {
		req.PrepareConcurrency = browserPrepareLimit(state)
	}
	req.Revision++
	state.Pool = &req
	if err = s.saveBrowserState(ctx, 0, state); err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	out := poolDTO(state, time.Now())
	s.attachPoolPrices(ctx, state, &out)
	return out, nil
}

func (s *service) BrowserPoolPairing(ctx context.Context) (domain.BrowserVideoPairing, error) {
	if err := browserPoolAdmin(ctx); err != nil {
		return domain.BrowserVideoPairing{}, err
	}
	return domain.BrowserVideoPairing{}, browserError("网站号池仅使用服务器账号，请导入 Cookie 或添加云端账号；个人电脑连接请在用户端设置")
}

func (s *service) SaveBrowserPoolAccount(ctx context.Context, id string, req domain.BrowserPoolAccountUpdate) (domain.BrowserPoolDTO, error) {
	if err := browserPoolAdmin(ctx); err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	s.browserHostMu.Lock()
	defer s.browserHostMu.Unlock()
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len([]rune(req.Name)) > 40 || req.Priority < 0 || req.Priority > 999 || len(req.Models) < 1 || len(req.Models) > 2 {
		return domain.BrowserPoolDTO{}, browserError("请填写账号名称、0–999 的优先级及可用型号")
	}
	for _, model := range req.Models {
		if model != "seedance-2.0" && model != "seedance-2.0-fast" {
			return domain.BrowserPoolDTO{}, browserError("账号型号无效")
		}
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	if poolSettings(&state).Revision != req.Revision {
		return domain.BrowserPoolDTO{}, browserError("账号池设置已变化，请重新加载后保存")
	}
	i := slices.IndexFunc(state.Devices, func(d domain.BrowserVideoDevice) bool { return d.ID == id && d.Pool != nil })
	if i < 0 {
		return domain.BrowserPoolDTO{}, browserError("账号连接不存在")
	}
	d := &state.Devices[i]
	if d.RemovalPending {
		return domain.BrowserPoolDTO{}, browserError("账号正在删除，不能修改设置")
	}
	if req.Enabled && !hostedSessionUsable(*d, time.Now()) {
		return domain.BrowserPoolDTO{}, browserError("请先完成服务器账号登录状态检查，确认可用后再启用")
	}
	d.Name = req.Name
	// dailyLimit 仅保留旧存储兼容；新旧客户端都不能再配置本站次数拦截。
	d.Pool.Enabled, d.Pool.Priority, d.Pool.Models = req.Enabled, req.Priority, slices.Compact(slices.Sorted(slices.Values(req.Models)))
	state.Pool.Revision++
	if err = s.saveBrowserState(ctx, 0, state); err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	return poolDTO(state, time.Now()), nil
}

func (s *service) BrowserPoolAccountAction(ctx context.Context, id, action string) (domain.BrowserPoolDTO, error) {
	if err := browserPoolAdmin(ctx); err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	if action == "remove" {
		return s.removeBrowserPoolAccount(ctx, id)
	}
	s.browserHostMu.Lock()
	defer s.browserHostMu.Unlock()
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	i := slices.IndexFunc(state.Devices, func(d domain.BrowserVideoDevice) bool { return d.ID == id && d.Pool != nil })
	if i < 0 {
		return domain.BrowserPoolDTO{}, browserError("账号连接不存在")
	}
	if state.Devices[i].RemovalPending {
		return domain.BrowserPoolDTO{}, browserError("账号正在删除，不能恢复调度")
	}
	if reason := poolDeleteBlocked(state, state.Devices[i], time.Now()); reason != "" {
		return domain.BrowserPoolDTO{}, browserError(reason)
	}
	if action != "resume" {
		return domain.BrowserPoolDTO{}, browserError("账号操作无效")
	}
	if !hostedSessionUsable(state.Devices[i], time.Now()) {
		return domain.BrowserPoolDTO{}, browserError("请先更新 Cookie 或登录，并检查账号状态")
	}
	state.Devices[i].Pool.BlockedReason, state.Devices[i].Pool.BlockedUntil = "", ""
	poolSettings(&state).Revision++
	if err = s.saveBrowserState(ctx, 0, state); err != nil {
		return domain.BrowserPoolDTO{}, err
	}
	return poolDTO(state, time.Now()), nil
}

// Caller holds browserMu; user projections must still filter OwnerID.
func (s *service) userBrowserState(ctx context.Context, owner int64) (domain.BrowserVideoState, error) {
	state, err := s.browserVideos.Load(ctx, owner)
	if err != nil {
		return state, err
	}
	pool, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		return state, err
	}
	state.Jobs = append(state.Jobs, pool.Jobs...)
	state.Pool = pool.Pool
	return state, nil
}

func (s *service) browserUserJobState(ctx context.Context, owner int64, id string) (int64, domain.BrowserVideoState, error) {
	state, err := s.browserVideos.Load(ctx, owner)
	if err != nil {
		return owner, state, err
	}
	if browserJobIndex(state, id, "") >= 0 {
		return owner, state, nil
	}
	pool, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		return 0, pool, err
	}
	i := browserJobIndex(pool, id, "")
	if i < 0 || pool.Jobs[i].OwnerID != owner {
		return 0, domain.BrowserVideoState{}, ErrRunNotFound
	}
	return 0, pool, nil
}

func (s *service) poolModels(ctx context.Context) ([]VideoModelDTO, error) {
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.browserVideos.Load(ctx, 0)
	if err != nil {
		return nil, err
	}
	list := []VideoModelDTO{}
	if state.Pool == nil || !state.Pool.Enabled {
		return list, nil
	}
	for _, model := range []string{"seedance-2.0", "seedance-2.0-fast"} {
		price := state.Pool.Prices[model]
		plan, priceErr := s.freezePoolPrice(ctx, model, price)
		if priceErr != nil {
			continue
		}
		dto := browserVideoModel(browserPoolDevice, model, "网站豆包账号池", "platform")
		dto.Ready = slices.ContainsFunc(state.Devices, func(d domain.BrowserVideoDevice) bool {
			return d.Pool != nil && d.Pool.Enabled && !d.Revoked && hostedSessionUsable(d, time.Now()) && slices.Contains(d.Pool.Models, model)
		})
		if !dto.Ready {
			dto.ConfigError = "网站账号池暂未配置该型号的可用账号"
		}
		dto.Price = modelDisplayPrice([]*modelPrice{{Mode: "per_request", UnitPrice: price}})
		description := rating.Describe(*plan)
		dto.PriceDescription = &description
		dto.RequestPrice = requestPriceOnly(dto.Price)
		list = append(list, dto)
	}
	return list, nil
}

func poolWaitLabel(state domain.BrowserVideoState, model string) string {
	if state.Pool == nil || !state.Pool.Enabled {
		return "网站账号池已暂停接单"
	}
	online, quota, attention := false, false, false
	now := time.Now()
	for _, d := range state.Devices {
		if !d.Hosted || d.Pool == nil || !d.Pool.Enabled || !slices.Contains(d.Pool.Models, model) {
			continue
		}
		if poolOnline(d, now) {
			online = true
		}
		if !hostedSessionUsable(d, now) || poolBlocked(*d.Pool, now) && d.Pool.BlockedReason != "quota_exhausted" {
			attention = true
		}
		if !poolBlocked(*d.Pool, now) {
			quota = true
		}
	}
	if !online {
		return "等待网站账号连接"
	}
	if !quota {
		if attention {
			return "等待网站账号恢复连接或权限"
		}
		return "等待网站账号额度恢复"
	}
	return "等待网站账号分配"
}

func poolQueue(state domain.BrowserVideoState, job domain.BrowserVideoJob) *domain.QueueStatusDTO {
	q := &domain.QueueStatusDTO{}
	for _, j := range state.Jobs {
		if j.Pool == job.Pool && (job.Pool || j.DeviceID == job.DeviceID) && j.Phase == "queued" {
			q.Total++
			if j.ID == job.ID {
				q.Position = q.Total
			}
		}
	}
	return q
}

func poolAccountFailure(state *domain.BrowserVideoState, j *domain.BrowserVideoJob, code string) bool {
	if j.Batch != nil {
		return false
	}
	if j.Pool && (code == "login" || code == "verification") {
		for n := range state.Devices {
			d := &state.Devices[n]
			if d.ID == j.DeviceID && d.Hosted {
				d.HostLoginInvalidAt = time.Now().UnixMilli()
				d.HostSession.Status = "expired"
				if code == "verification" {
					d.HostSession.Status = "verification"
				}
				d.HostSession.CheckRequested = true
			}
		}
	}
	if !j.Pool || j.RetryOf != "" || j.SubmissionStarted || j.SessionURL != "" || !slices.Contains([]string{"quota_exhausted", "login", "verification", "model_access"}, code) {
		return false
	}
	i := slices.IndexFunc(state.Devices, func(d domain.BrowserVideoDevice) bool { return d.ID == j.DeviceID })
	if i < 0 || state.Devices[i].Pool == nil {
		return false
	}
	a := state.Devices[i].Pool
	a.BlockedReason, a.BlockedUntil = code, ""
	if code == "quota_exhausted" {
		_, next := poolCalendar(time.Now())
		a.BlockedUntil = next.Format(time.RFC3339)
	}
	// 派发版本进入新的尝试。旧浏览器凭证无法访问重新派发后的任务或素材。
	j.DeviceID, j.Phase, j.ErrorCode, j.QuotaDay = "", "queued", "", ""
	j.Preparation, j.ReferenceUploads = nil, nil
	j.Attempt++
	j.Revision++
	st := j.Run.States[j.NodeID]
	st.Status, st.Error = "queued", ""
	st.VideoProgress = browserVideoProgress("queued", nil)
	j.Run.States[j.NodeID] = st
	return true
}

func poolOwnerError() error { return fmt.Errorf("网站账号池任务缺少有效所属用户") }

func validPoolAttempt(ctx context.Context, j domain.BrowserVideoJob) bool {
	return !j.Pool || j.Attempt > 0 && domain.BrowserAttempt(ctx) == j.Attempt
}

func browserJobMessage(j domain.BrowserVideoJob) string {
	if !j.SubmissionStarted && j.SessionURL == "" && slices.Contains([]string{"page_changed", "page_connection", "controls_not_ready", "editor_not_ready", "node_component_unavailable"}, j.ErrorCode) {
		if diagnostic := browserCanvasDiagnostic(j.Preparation); diagnostic != "" {
			return diagnostic + "，原任务已保留，请核对原页面后继续检查"
		}
	}
	if j.ErrorCode == "node_creation_unconfirmed" || j.ErrorCode == "uncertain" && !j.SubmissionStarted && j.SessionURL == "" && j.Preparation != nil && slices.Contains([]string{"create-node", "recover-node", "create-planned-node", "recover-planned-node"}, j.Preparation.Step) {
		if j.Pool {
			return "网站账号池视频节点创建结果待核对，尚未提交生成；请联系管理员检查原画布"
		}
		return browserMessages["node_creation_unconfirmed"]
	}
	if !j.Pool {
		return browserMessages[j.ErrorCode]
	}
	switch j.ErrorCode {
	case "content_review":
		return "审核不通过，请检查提示词和参考素材后重试；本次本站费用已释放"
	case "pool_billing":
		return browserMessages[j.ErrorCode]
	case "generation":
		return "视频生成失败，请检查任务内容后重试；本次本站费用已释放"
	case "uncertain":
		return "网站账号池提交结果待核对，请联系管理员处理；系统不会重复生成"
	case "download":
		return "视频已生成，等待网站账号连接回传，请联系管理员处理"
	default:
		return "网站账号池任务已暂停，请联系管理员处理，或结束本次等待"
	}
}
