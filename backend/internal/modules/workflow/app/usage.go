package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"context"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

type usageContextKey struct{}

type usageTrace struct {
	mu      sync.Mutex
	s       *service
	r       domain.UsageRecord
	secrets []string
}

var usageSecretPattern = regexp.MustCompile(`(?i)(bearer\s+)[^\s"<>]+|sk-[a-zA-Z0-9_-]+|((?:api[_-]?key|authorization|access[_-]?token|password|secret)["']?\s*[:=]\s*["']?)[^\s,"'<>}]+`)
var usageURLPattern = regexp.MustCompile(`https?://[^\s"<>]+`)
var usageDataPattern = regexp.MustCompile(`data:[^\s"<>]+`)
var usageBearerPattern = regexp.MustCompile(`(?i)bearer\s+[^\s"<>]+`)

// 只保留诊断信息；令牌、带签名的查询串和内联文件不进入管理日志。
func cleanUsageText(v string, secrets []string) string {
	for _, key := range secrets {
		if key != "" {
			v = strings.ReplaceAll(v, key, "[已隐藏]")
		}
	}
	v = usageBearerPattern.ReplaceAllString(v, "[已隐藏]")
	v = usageSecretPattern.ReplaceAllString(v, "[已隐藏]")
	v = usageDataPattern.ReplaceAllString(v, "[内联文件已隐藏]")
	v = usageURLPattern.ReplaceAllStringFunc(v, func(raw string) string {
		u, err := url.Parse(raw)
		if err != nil {
			return "[链接已隐藏]"
		}
		u.User = nil
		u.RawQuery = ""
		u.Fragment = ""
		return u.String()
	})
	if len([]rune(v)) > 8000 {
		v = string([]rune(v)[:8000]) + "…"
	}
	return v
}

func (s *service) beginUsage(ctx context.Context, kind, title, model, wf, node, run string) (*usageTrace, error) {
	if s.usage == nil {
		return nil, nil
	}
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.ID <= 0 {
		return nil, nil
	}
	t := &usageTrace{s: s, r: domain.UsageRecord{ID: "ur_" + randHex(16), RequestID: ctxutil.RequestID(ctx), UserID: u.ID, UserName: u.Name, Kind: kind, Title: title, Model: model, WorkflowID: wf, NodeID: node, RunID: run, Status: "queued", CreatedAt: time.Now().UTC().Format(time.RFC3339Nano)}}
	t.loadSecrets()
	if device, _, personal := browserModel(model); personal {
		t.r.ExecutionMode, t.r.Provider = "personal_browser", "豆包个人账号"
		if device == browserPoolDevice {
			t.r.ExecutionMode, t.r.Provider = "pool_browser", "网站豆包账号池"
		}
	}
	t.r.Events = []domain.UsageEvent{{Time: t.r.CreatedAt, Level: "info", Message: "请求已接收，等待校验与执行"}}
	if err := t.persistLocked(); err != nil {
		return nil, fmt.Errorf("保存使用记录失败，请稍后重试: %w", err)
	}
	return t, nil
}

func (t *usageTrace) loadSecrets() {
	s := t.s
	if s.videoModels != nil {
		s.videoModels.mu.Lock()
		for _, p := range s.videoModels.platforms {
			t.secrets = append(t.secrets, p.Key)
		}
		for _, p := range s.videoModels.managed {
			t.secrets = append(t.secrets, p.Key)
		}
		for _, p := range s.videoModels.users {
			if p.OwnerID == t.r.UserID {
				t.secrets = append(t.secrets, p.Key)
			}
		}
		s.videoModels.mu.Unlock()
	}
	if s.imageModels != nil {
		s.imageModels.mu.Lock()
		for _, p := range s.imageModels.managed {
			t.secrets = append(t.secrets, p.Key)
		}
		s.imageModels.mu.Unlock()
	}
}

func (t *usageTrace) persistLocked() error {
	r := t.r
	clean := func(v string) string {
		if t.s.models != nil {
			v = t.s.models.RedactDiagnostic(r.UserID, v)
		}
		return cleanUsageText(v, t.secrets)
	}
	r.Title = clean(r.Title)
	r.Model = clean(r.Model)
	r.UserName = clean(r.UserName)
	r.Error = clean(r.Error)
	r.Provider = clean(r.Provider)
	if r.Usage != nil {
		copy := *r.Usage
		copy.TaskID = clean(copy.TaskID)
		copy.Status = clean(copy.Status)
		r.Usage = &copy
	}
	r.Events = append([]domain.UsageEvent{}, r.Events...)
	for i := range r.Events {
		r.Events[i].Message = clean(r.Events[i].Message)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	err := t.s.usage.Save(ctx, r)
	if err != nil && t.s.logger != nil {
		t.s.logger.Error("保存使用记录失败", "id", r.ID, "error", err)
	}
	return err
}

func (t *usageTrace) event(level, message string) {
	if t == nil || message == "" {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	message = cleanUsageText(message, t.secrets)
	if n := len(t.r.Events); n > 0 && t.r.Events[n-1].Message == message {
		return
	}
	t.r.Events = append(t.r.Events, domain.UsageEvent{Time: time.Now().UTC().Format(time.RFC3339Nano), Level: level, Message: message})
	_ = t.persistLocked()
}

func (t *usageTrace) running() {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.r.Status = "running"
	if t.r.StartedAt == "" {
		t.r.StartedAt = time.Now().UTC().Format(time.RFC3339Nano)
	}
	t.mu.Unlock()
	t.event("info", "已取得并发名额，开始执行")
}

func (t *usageTrace) metadata(n NodeDTO) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.r.Title = n.Title
	t.r.Model = n.Model
}

func (t *usageTrace) model(name string) {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.r.Model = name
	t.mu.Unlock()
}

func (t *usageTrace) provider(id, base, secret string) {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.r.Provider = id
	t.secrets = append(t.secrets, secret)
	t.mu.Unlock()
	t.event("info", "调用服务商 "+id+"（"+providerOrigin(base)+"）")
}

func (t *usageTrace) receipt(v meter.Usage) {
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	previous := t.r.Usage
	u := meter.Usage{}
	if previous != nil {
		u = *previous
	}
	if v.TaskID != "" {
		u.TaskID = v.TaskID
	}
	u.Status = v.Status
	u.CopyPricing(v)
	if v.EstimatedCost != "" {
		u.EstimatedCost = v.EstimatedCost
	}
	if v.Tokens != nil {
		u.Tokens = v.Tokens
	}
	if v.Settled {
		u.ActualCost = v.ActualCost
		u.Settled = true
	}
	if v.Billing != nil {
		u.ActualCost, u.Settled = v.ActualCost, v.Settled
	}
	if v.RefundedCost != "" {
		u.RefundedCost = v.RefundedCost
	}
	t.r.Usage = &u
	if previous == nil || previous.Status != u.Status || previous.TaskID != u.TaskID || previous.ActualCost != u.ActualCost || previous.RefundedCost != u.RefundedCost {
		msg := "收到费用回执，上游状态：" + u.Status
		if u.TaskID != "" {
			msg += "；任务编号：" + u.TaskID
		}
		if u.ActualCost != "" {
			msg += "；费用：¥" + u.ActualCost
		}
		if u.RefundedCost != "" {
			msg += "；已退回：¥" + u.RefundedCost
		}
		t.r.Events = append(t.r.Events, domain.UsageEvent{Time: time.Now().UTC().Format(time.RFC3339Nano), Level: "info", Message: cleanUsageText(msg, t.secrets)})
	}
	_ = t.persistLocked()
}

func (t *usageTrace) finish(status string, err error, u *meter.Usage, wallet bool) {
	if t == nil {
		return
	}
	if u != nil {
		t.receipt(*u)
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.r.FinishedAt != "" {
		return
	}
	t.r.Status = status
	t.r.WalletTracked = t.r.WalletTracked || wallet
	t.r.FinishedAt = time.Now().UTC().Format(time.RFC3339Nano)
	start, _ := time.Parse(time.RFC3339Nano, t.r.CreatedAt)
	t.r.DurationMs = time.Since(start).Milliseconds()
	message, level := "请求已完成", "ok"
	if err != nil {
		t.r.InternalReason = domain.ImageInternalReason(err)
		t.r.Error = cleanUsageText(err.Error(), t.secrets)
		message = t.r.Error
		level = "error"
	}
	t.r.Events = append(t.r.Events, domain.UsageEvent{Time: t.r.FinishedAt, Level: level, Message: message})
	_ = t.persistLocked()
}

func usageFrom(ctx context.Context) *usageTrace {
	t, _ := ctx.Value(usageContextKey{}).(*usageTrace)
	return t
}
func withUsage(ctx context.Context, t *usageTrace) context.Context {
	if t == nil {
		return ctx
	}
	return context.WithValue(ctx, usageContextKey{}, t)
}
func usageOutcome(err error) string {
	if errors.Is(err, context.Canceled) {
		return "cancelled"
	}
	if err != nil {
		return "failed"
	}
	return "succeeded"
}

func (s *service) prepareRunUsage(ctx context.Context, wf WorkflowDTO, r *liveRun, retained map[string]NodeRunDTO) error {
	r.usage = map[string]*usageTrace{}
	for _, n := range wf.Nodes {
		if _, skip := retained[n.ID]; skip || n.IO && n.Role != roleVideo || n.Role == roleImage || n.MediaDisplayOnly {
			continue
		}
		kind := "text"
		if n.Role == roleVideo {
			kind = "video"
		}
		t, err := s.beginUsage(ctx, kind, n.Title, n.Model, wf.ID, n.ID, r.id)
		if err != nil {
			for _, old := range r.usage {
				old.finish("rejected", err, nil, false)
			}
			return err
		}
		r.usage[n.ID] = t
		t.event("info", "已进入任务队列，等待上游依赖及可用并发名额")
	}
	return nil
}

// StartRun 在运行前被校验拒绝时仍留下记录，已接受的运行由各节点分别记录。
func (s *service) StartRun(ctx context.Context, id, from, mode string) (string, error) {
	run, err := s.startRun(ctx, id, from, mode)
	if errors.Is(err, ErrWorkflowPreview) {
		return run, err
	}
	if _, ok := ctxutil.CurrentUser(ctx); err != nil && ok {
		kind, title, model := "workflow", "工作流提交", ""
		if f, e := s.loadDefinition(ctx, id); e == nil {
			for _, n := range f.Workflow.Nodes {
				if n.ID == from {
					title, model = n.Title, n.Model
					kind = "text"
					if n.Role == roleVideo {
						kind = "video"
					}
					break
				}
			}
		}
		t, e := s.beginUsage(ctx, kind, title, model, id, from, "")
		if e == nil {
			t.finish("rejected", err, nil, false)
		}
	}
	return run, err
}

func (s *service) Assist(ctx context.Context, req AssistReq) (out AssistResp, err error) {
	t, err := s.beginUsage(ctx, "assist", "AI 辅助 · "+req.Mode, req.Model, "", "", "")
	if err != nil {
		return out, err
	}
	ctx = withUsage(ctx, t)
	ctx = meter.WithObserver(ctx, func(u meter.Usage) error { t.receipt(u); return nil })
	t.running()
	defer func() { t.finish(usageOutcome(err), err, nil, false) }()
	return s.assist(ctx, req)
}
