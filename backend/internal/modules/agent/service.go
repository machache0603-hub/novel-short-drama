package agent

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"sync"
	"time"
)

// 消费者接口由 main.go 适配；agent 不依赖 workflow。
type Engine interface {
	AvailableBalance(context.Context) (string, error)
	Models(context.Context) ([]chat.ModelInfo, error)
	Stream(context.Context, string, chat.Request, int64, func(chat.Event)) (chat.Result, error)
	CheckCanvas(context.Context, string) error
	RecordTools(context.Context, string, []string, string) error
}
type Repository interface {
	read(context.Context, int64) (userThreads, error)
	write(context.Context, int64, userThreads) error
	settings(context.Context) (SettingsDTO, error)
	saveSettings(context.Context, SettingsDTO) error
}
type Service interface {
	Create(context.Context, CreateReq) (ThreadDTO, error)
	List(context.Context) ([]ThreadDTO, error)
	Get(context.Context, string) (ThreadDTO, error)
	Delete(context.Context, string) error
	Run(context.Context, string, SendReq, func(EventDTO)) error
	ToolResult(context.Context, string, ToolResultReq) error
	Stop(context.Context, string) error
	Catalog(context.Context, string, string) (CatalogDTO, error)
	Settings(context.Context) (SettingsDTO, error)
	AdminCatalog(context.Context) (CatalogDTO, error)
	UpdateSettings(context.Context, SettingsDTO) (SettingsDTO, error)
}
type activeRun struct {
	ctx      context.Context
	uid      int64
	id       string
	cancel   context.CancelFunc
	results  chan ToolResultReq
	waiting  string
	received bool
}
type service struct {
	mu                          sync.Mutex
	repo                        Repository
	engine                      Engine
	registry                    registry
	active                      map[string]*activeRun
	computeTimeout, toolTimeout time.Duration
}

func userID(ctx context.Context, write bool) (int64, error) {
	ctx = selfContext(ctx)
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.ID <= 0 {
		return 0, errs.Unauthorized(150008, "请先登录")
	}
	if write && ctxutil.IsReadOnly(ctx) {
		return 0, ErrReadOnly
	}
	return u.ID, nil
}

type askOnlyKey struct{}

func selfContext(ctx context.Context) context.Context {
	if ctxutil.IsReadOnly(ctx) {
		if actor, ok := ctxutil.ViewActor(ctx); ok {
			return context.WithValue(ctxutil.WithReadOnly(ctxutil.WithCurrentUser(ctx, actor), false), askOnlyKey{}, true)
		}
	}
	return ctx
}
func newID() string                    { var b [16]byte; _, _ = rand.Read(b[:]); return hex.EncodeToString(b[:]) }
func copyThread(t ThreadDTO) ThreadDTO { t.Messages = append([]MessageDTO{}, t.Messages...); return t }
func bounded(text string, n int) string {
	runes := []rune(text)
	if len(runes) > n {
		return string(runes[:n])
	}
	return text
}
func (s *service) Create(ctx context.Context, req CreateReq) (ThreadDTO, error) {
	ctx = selfContext(ctx)
	uid, err := userID(ctx, true)
	if err != nil {
		return ThreadDTO{}, err
	}
	if err = s.engine.CheckCanvas(ctx, req.CanvasID); err != nil {
		return ThreadDTO{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state, err := s.repo.read(ctx, uid)
	if err != nil {
		return ThreadDTO{}, err
	}
	now := time.Now().UTC()
	title := bounded(strings.TrimSpace(req.Title), 60)
	if title == "" {
		title = "新对话"
	}
	t := ThreadDTO{ID: newID(), Title: title, CanvasID: req.CanvasID, Messages: []MessageDTO{}, CreatedAt: now, UpdatedAt: now}
	state.Threads = append(state.Threads, t)
	// 正在进行的对话不被上限清理；其余按创建时间删除最旧记录。
	for len(state.Threads) > 100 {
		index := -1
		for i, item := range state.Threads {
			if s.active[item.ID] == nil {
				index = i
				break
			}
		}
		if index < 0 {
			return ThreadDTO{}, ErrBusy
		}
		state.Threads = append(state.Threads[:index], state.Threads[index+1:]...)
	}
	return t, s.repo.write(ctx, uid, state)
}
func (s *service) List(ctx context.Context) ([]ThreadDTO, error) {
	ctx = selfContext(ctx)
	uid, err := userID(ctx, false)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state, err := s.repo.read(ctx, uid)
	out := []ThreadDTO{}
	for i := len(state.Threads) - 1; i >= 0; i-- {
		t := state.Threads[i]
		t.Messages = nil
		t.Summary = ""
		out = append(out, t)
	}
	return out, err
}
func (s *service) get(ctx context.Context, uid int64, id string) (ThreadDTO, error) {
	state, err := s.repo.read(ctx, uid)
	if err != nil {
		return ThreadDTO{}, err
	}
	for _, t := range state.Threads {
		if t.ID == id {
			if s.active[id] == nil {
				for i := range t.Messages {
					if t.Messages[i].Status == "running" {
						t.Messages[i].Status = "interrupted"
					}
				}
			}
			return copyThread(t), nil
		}
	}
	return ThreadDTO{}, ErrNotFound
}
func (s *service) Get(ctx context.Context, id string) (ThreadDTO, error) {
	ctx = selfContext(ctx)
	uid, err := userID(ctx, false)
	if err != nil {
		return ThreadDTO{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.get(ctx, uid, id)
}
func trimThread(t *ThreadDTO) {
	if len(t.Messages) > 200 {
		old := t.Messages[:len(t.Messages)-200]
		for _, m := range old {
			if m.Role == "user" || m.Role == "assistant" {
				t.Summary = bounded(t.Summary+"\n"+m.Role+": "+bounded(m.Content, 250), 4000)
			}
		}
		t.Messages = t.Messages[len(t.Messages)-200:]
	}
}
func (s *service) put(ctx context.Context, uid int64, t ThreadDTO) error {
	state, err := s.repo.read(ctx, uid)
	if err != nil {
		return err
	}
	t.UpdatedAt = time.Now().UTC()
	trimThread(&t)
	for i := range state.Threads {
		if state.Threads[i].ID == t.ID {
			state.Threads[i] = t
			return s.repo.write(ctx, uid, state)
		}
	}
	return ErrNotFound
}
func (s *service) Delete(ctx context.Context, id string) error {
	ctx = selfContext(ctx)
	uid, err := userID(ctx, true)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if r := s.active[id]; r != nil {
		if r.uid != uid {
			return ErrNotFound
		}
		return ErrBusy
	}
	state, err := s.repo.read(ctx, uid)
	if err != nil {
		return err
	}
	n := len(state.Threads)
	state.Threads = slices.DeleteFunc(state.Threads, func(t ThreadDTO) bool { return t.ID == id })
	if n == len(state.Threads) {
		return ErrNotFound
	}
	return s.repo.write(ctx, uid, state)
}
func (s *service) Catalog(ctx context.Context, page, mode string) (CatalogDTO, error) {
	ctx = selfContext(ctx)
	if only, _ := ctx.Value(askOnlyKey{}).(bool); only {
		mode = "ask"
	}
	if _, err := userID(ctx, false); err != nil {
		return CatalogDTO{}, err
	}
	settings, err := s.repo.settings(ctx)
	if err != nil {
		return CatalogDTO{}, err
	}
	models, err := s.engine.Models(ctx)
	if err != nil {
		return CatalogDTO{}, err
	}
	if len(settings.Models) > 0 {
		models = slices.DeleteFunc(models, func(m chat.ModelInfo) bool { return !slices.Contains(settings.Models, m.Ref) })
	}
	skills, tools, _ := s.registry.enabled(page, mode, settings)
	available, err := s.engine.AvailableBalance(ctx)
	if err != nil {
		return CatalogDTO{}, err
	}
	return CatalogDTO{Available: available, Skills: skills, Tools: tools, Models: models, DefaultModel: settings.DefaultModel, CostLimitMicros: settings.CostLimitMicros}, nil
}
func (s *service) Settings(ctx context.Context) (SettingsDTO, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.Role != "admin" || ctxutil.IsReadOnly(ctx) {
		return SettingsDTO{}, errs.Forbidden(150009, "需要管理员权限")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.repo.settings(ctx)
}
func (s *service) UpdateSettings(ctx context.Context, v SettingsDTO) (SettingsDTO, error) {
	if _, err := s.Settings(ctx); err != nil {
		return v, err
	}
	if v.CostLimitMicros < 1 || v.CostLimitMicros > 100000000 || len(v.Models) > 500 {
		return v, ErrInvalid
	}
	for _, id := range v.EnabledSkills {
		if !slices.ContainsFunc(s.registry.skills, func(sk SkillDTO) bool { return sk.ID == id }) {
			return v, ErrInvalid
		}
	}
	if len(v.Models) > 0 && v.DefaultModel != "" && !slices.Contains(v.Models, v.DefaultModel) {
		return v, ErrInvalid
	}
	available, err := s.engine.Models(ctx)
	if err != nil {
		return v, err
	}
	if v.DefaultModel != "" && !slices.ContainsFunc(available, func(m chat.ModelInfo) bool { return m.Ref == v.DefaultModel }) {
		return v, ErrInvalid
	}
	seen := map[string]bool{}
	for _, ref := range v.Models {
		if len(ref) > 128 || seen[ref] || !slices.ContainsFunc(available, func(m chat.ModelInfo) bool { return m.Ref == ref }) {
			return v, ErrInvalid
		}
		seen[ref] = true
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	old, err := s.repo.settings(ctx)
	if err != nil {
		return v, err
	}
	if old.Revision != v.Revision {
		return v, ErrConflict
	}
	v.Revision++
	return v, s.repo.saveSettings(ctx, v)
}
func (s *service) AdminCatalog(ctx context.Context) (CatalogDTO, error) {
	if _, err := s.Settings(ctx); err != nil {
		return CatalogDTO{}, err
	}
	models, err := s.engine.Models(ctx)
	tools := []ToolDTO{}
	for _, tool := range s.registry.tools {
		tools = append(tools, tool)
	}
	return CatalogDTO{Skills: s.registry.skills, Models: models, Tools: tools}, err
}
func (s *service) Stop(ctx context.Context, id string) error {
	ctx = selfContext(ctx)
	uid, err := userID(ctx, true)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, err = s.get(ctx, uid, id); err != nil {
		return err
	}
	if r := s.active[id]; r != nil && r.uid == uid {
		r.cancel()
	}
	return nil
}
func (s *service) ToolResult(ctx context.Context, id string, v ToolResultReq) error {
	ctx = selfContext(ctx)
	uid, err := userID(ctx, true)
	if err != nil {
		return err
	}
	if !validResult(v.Result) {
		return ErrTool
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.active[id]
	if r == nil || r.ctx.Err() != nil || r.uid != uid || r.id != v.RunID || r.waiting != v.CallID || r.received {
		return ErrTool
	}
	r.received = true
	r.results <- v
	return nil
}
func history(t ThreadDTO) []chat.Message {
	messages := []chat.Message{}
	// 按用户轮次取最近六轮，当前轮的十二次工具往返始终保持完整。
	starts := []int{}
	for i, m := range t.Messages {
		if m.Role == "user" {
			starts = append(starts, i)
		}
	}
	start := len(t.Messages)
	if len(starts) > 0 {
		start = starts[max(0, len(starts)-6)]
	}
	summary := t.Summary
	for _, m := range t.Messages[:start] {
		if m.Role == "user" || m.Role == "assistant" {
			summary = bounded(summary+"\n"+m.Role+": "+bounded(m.Content, 200), 4000)
		}
	}
	if summary != "" {
		messages = append(messages, chat.Message{Role: "user", Content: dataText("早期对话摘要：" + summary)})
	}
	completed := map[string]bool{}
	for _, m := range t.Messages[start:] {
		if m.Role == "tool" {
			completed[m.CallID] = true
		}
	}
	allowed := map[string]bool{}
	for _, m := range t.Messages[start:] {
		if m.Status == "interrupted" || m.Status == "stopped" {
			continue
		}
		if m.Role == "tool" && !allowed[m.CallID] {
			continue
		}
		if len(m.Calls) > 0 {
			complete := true
			for _, c := range m.Calls {
				if !completed[c.ID] {
					complete = false
				}
			}
			if !complete {
				if m.Content != "" {
					messages = append(messages, chat.Message{Role: "assistant", Content: m.Content})
				}
				continue
			}
			for _, c := range m.Calls {
				allowed[c.ID] = true
			}
		}
		messages = append(messages, chat.Message{Role: m.Role, Content: m.Content, Calls: m.Calls, CallID: m.CallID})
	}
	return messages
}
func (s *service) Run(ctx context.Context, id string, req SendReq, emit func(EventDTO)) (err error) {
	ctx = selfContext(ctx)
	if only, _ := ctx.Value(askOnlyKey{}).(bool); only && req.Mode != "ask" {
		return ErrReadOnly
	}
	uid, err := userID(ctx, true)
	if err != nil {
		return err
	}
	pageKnown := slices.ContainsFunc(s.registry.skills, func(skill SkillDTO) bool { return slices.Contains(skill.Pages, req.Page) })
	if !pageKnown || (req.Mode != "ask" && req.Mode != "operate") || strings.TrimSpace(req.Content) == "" || len(req.Content) > 16000 || len(req.Context) > 16000 || len(req.Docs) > 64<<10 {
		return ErrInvalid
	}
	if req.ReadOnly && req.Mode == "operate" {
		return ErrReadOnly
	}
	if req.CanvasID != "" {
		if err = s.engine.CheckCanvas(ctx, req.CanvasID); err != nil {
			return err
		}
	}
	catalog, err := s.Catalog(ctx, req.Page, req.Mode)
	if err != nil {
		return err
	}
	index := slices.IndexFunc(catalog.Models, func(m chat.ModelInfo) bool { return m.Ref == req.Model })
	if index < 0 {
		return ErrInvalid
	}
	model := catalog.Models[index]
	if req.Mode == "operate" && !model.Capabilities.Tools {
		return ErrInvalid
	}
	s.mu.Lock()
	t, err := s.get(ctx, uid, id)
	if err != nil {
		s.mu.Unlock()
		return err
	}
	count := 0
	for _, r := range s.active {
		if r.uid == uid {
			count++
		}
	}
	if count >= 2 || s.active[id] != nil {
		s.mu.Unlock()
		return ErrBusy
	}
	if t.CostMicros >= catalog.CostLimitMicros {
		s.mu.Unlock()
		return ErrLimit
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	active := &activeRun{ctx: ctx, uid: uid, id: newID(), cancel: cancel, results: make(chan ToolResultReq, 1)}
	s.active[id] = active
	t.Model = req.Model
	t.CanvasID = req.CanvasID
	if len(t.Messages) == 0 {
		t.Title = bounded(req.Content, 40)
	}
	t.Messages = append(t.Messages, MessageDTO{ID: newID(), Role: "user", Content: req.Content, CreatedAt: time.Now().UTC()})
	err = s.put(ctx, uid, t)
	if err != nil {
		delete(s.active, id)
		s.mu.Unlock()
		return err
	}
	s.mu.Unlock()
	status := "done"
	toolNames := []string{}
	defer func() {
		if err != nil {
			status = "interrupted"
			if errors.Is(ctx.Err(), context.Canceled) {
				status = "interrupted"
			}
			emit(EventDTO{Type: "error", Text: publicError(err)})
			if len(t.Messages) > 0 && t.Messages[len(t.Messages)-1].Role == "assistant" {
				t.Messages[len(t.Messages)-1].Status = "interrupted"
			}
			t.Messages = append(t.Messages, MessageDTO{ID: newID(), Role: "assistant", Content: publicError(err), Status: "interrupted", CreatedAt: time.Now().UTC()})
		}
		for i := range t.Messages {
			if t.Messages[i].Status == "running" {
				t.Messages[i].Status = status
			}
		}
		trimThread(&t)
		finishCtx, finishCancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer finishCancel()
		s.mu.Lock()
		saveErr := s.put(finishCtx, uid, t)
		delete(s.active, id)
		s.mu.Unlock()
		_ = s.engine.RecordTools(finishCtx, req.Model, toolNames, status)
		if saveErr != nil && err == nil {
			err = saveErr
			emit(EventDTO{Type: "error", Text: "对话保存失败，请重新加载核对"})
		}
		emit(EventDTO{Type: "done", Thread: &t, RunID: active.id})
	}()
	settings, err := s.repo.settings(ctx)
	if err != nil {
		return err
	}
	_, tools, system := s.registry.enabled(req.Page, req.Mode, settings)
	available := map[string]ToolDTO{}
	specs := []chat.Tool{}
	for _, tool := range tools {
		available[tool.Name] = tool
		if model.Capabilities.Tools {
			specs = append(specs, tool.Tool)
		}
	}
	if len(req.Context) > 0 && json.Valid(req.Context) {
		system += "\n" + dataText("页面摘要："+string(req.Context))
	}
	if !model.Capabilities.Tools && len(req.Docs) > 0 && json.Valid(req.Docs) {
		system += "\n" + dataText("已检索使用文档："+string(req.Docs))
	}
	remaining := s.computeTimeout
	calls := 0
	seenCalls := map[string]bool{}
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if remaining <= 0 {
			return errs.New(150010, "本轮模型运行已达到5分钟上限")
		}
		if t.CostMicros >= settings.CostLimitMicros {
			return ErrLimit
		}
		messages := history(t)
		assistant := MessageDTO{ID: newID(), Role: "assistant", Status: "running", CreatedAt: time.Now().UTC()}
		t.Messages = append(t.Messages, assistant)
		last := len(t.Messages) - 1
		s.mu.Lock()
		err = s.put(ctx, uid, t)
		s.mu.Unlock()
		if err != nil {
			return err
		}
		callCtx, callCancel := context.WithTimeout(ctx, remaining)
		started := time.Now()
		result, callErr := s.engine.Stream(callCtx, req.Model, chat.Request{System: system, Messages: messages, Tools: specs}, settings.CostLimitMicros-t.CostMicros, func(ev chat.Event) {
			if ev.Type == "text_delta" {
				t.Messages[last].Content += ev.Text
				emit(EventDTO{Type: ev.Type, Text: ev.Text, RunID: active.id})
			}
		})
		remaining -= time.Since(started)
		callCancel()
		t.CostMicros += result.CostMicros
		t.Pending = t.Pending || result.Pending
		if callErr != nil {
			return callErr
		}
		t.Messages[last].Content = result.Message.Content
		t.Messages[last].Calls = result.Message.Calls
		t.Messages[last].Status = "running"
		if len(result.Message.Calls) == 0 {
			t.Messages[last].Status = "done"
			return nil
		}
		// 一轮中全部调用先校验，超额或非法调用不执行任何一个。
		if calls+len(result.Message.Calls) > 12 {
			return errs.New(150011, "本轮工具调用已达到12次上限")
		}
		for _, c := range result.Message.Calls {
			tool, ok := available[c.Name]
			if !ok || seenCalls[c.ID] || c.ID == "" || s.registry.validateCall(tool, c.Arguments) != nil {
				return ErrTool
			}
			seenCalls[c.ID] = true
		}
		for _, c := range result.Message.Calls {
			calls++
			tool := available[c.Name]
			toolNames = append(toolNames, c.Name)
			// 当前注册工具均在浏览器侧。新增服务器工具时由注册项提供执行函数。
			var value json.RawMessage
			if execute := s.registry.server[c.Name]; tool.Side == "server" && execute != nil {
				value, err = execute(ctx, c.Arguments)
				if err != nil {
					return err
				}
			} else if tool.Side == "client" {
				s.mu.Lock()
				active.waiting = c.ID
				active.received = false
				err = s.put(ctx, uid, t)
				s.mu.Unlock()
				if err != nil {
					return err
				}
				emit(EventDTO{Type: "tool_call", Call: &c, RunID: active.id, Risk: tool.Risk})
				timer := time.NewTimer(s.toolTimeout)
				select {
				case <-ctx.Done():
					timer.Stop()
					return ctx.Err()
				case <-timer.C:
					return errs.New(150012, "等待浏览器工具结果已超过10分钟，本轮已中断")
				case v := <-active.results:
					timer.Stop()
					value = v.Result
				}
				s.mu.Lock()
				active.waiting = ""
				s.mu.Unlock()
			} else {
				return ErrTool
			}
			if !validResult(value) {
				return ErrTool
			}
			t.Messages = append(t.Messages, MessageDTO{ID: newID(), Role: "tool", CallID: c.ID, Content: dataText(string(value)), CreatedAt: time.Now().UTC()})
			emit(EventDTO{Type: "tool_result", Text: c.ID, RunID: active.id})
		}
		t.Messages[last].Status = "done"
	}
}
func publicError(err error) string {
	if errors.Is(err, chat.ErrCostLimit) {
		return ErrLimit.Message
	}
	var business *errs.Error
	if errors.As(err, &business) {
		return business.Message
	}
	if errors.Is(err, context.Canceled) {
		return "本轮已中断，已应用的修改保留；可继续对话"
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "本轮运行超时，已中断"
	}
	return "本轮未完成，请核对模型、余额和费用上限后继续；结果不明的请求不会自动重发"
}
