package agent

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/rating"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
)

// 消费者接口由 main.go 适配；agent 不依赖 workflow。
type Engine interface {
	AvailableBalance(context.Context) (string, error)
	Models(context.Context) ([]chat.ModelInfo, error)
	Stream(context.Context, string, chat.Request, int64, func(chat.Event)) (chat.Result, error)
	// CheckCanvas 核对画布归属并返回画布名称（空编号返回空名称）。
	CheckCanvas(context.Context, string) (string, error)
	// CanvasNames 返回当前用户全部画布的名称，只用于对话列表显示。
	CanvasNames(context.Context) (map[string]string, error)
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
	List(context.Context, string) ([]ThreadDTO, error)
	Get(context.Context, string) (ThreadDTO, error)
	Billing(context.Context, string) (ThreadBillingDTO, error)
	Delete(context.Context, string) error
	Rename(context.Context, string, RenameReq) error
	MarkUndone(context.Context, string, UndoneReq) error
	Run(context.Context, string, SendReq, func(EventDTO)) error
	ToolResult(context.Context, string, ToolResultReq) error
	Stop(context.Context, string) error
	Catalog(context.Context, string, string) (CatalogDTO, error)
	Settings(context.Context) (SettingsDTO, error)
	AdminCatalog(context.Context) (CatalogDTO, error)
	MatchReferences(context.Context, MatchReq) (MatchResultDTO, error)
	EstimateMatch(context.Context, MatchReq) (MatchEstimateDTO, error)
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
	// 运行中的对话被撤销的修改：工具结果尚未落盘时先记在这里，保存时并入。
	pendingUndone map[string]map[string]bool
	// 正在进行参考图 AI 匹配的用户：同一用户同时只进行一次。
	matching map[int64]bool
}

// 每个用户最多保留的对话数，超出时自动删除最久未使用的对话。
const threadLimit = 100

// 撤销说明写在不可信数据之外，作为系统事实告诉模型。
const undoneNote = "（系统说明：用户之后已在画布上撤销了这次修改，相关改动已不存在。）"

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

// publicThread 返回给浏览器的对话：续轮状态只在服务器使用，不随消息返回。
func publicThread(t ThreadDTO) ThreadDTO {
	t = copyThread(t)
	for i := range t.Messages {
		t.Messages[i].State = nil
	}
	return t
}

// 单个对话保存的续轮状态总量上限；超出时先清除较早消息的状态（之后按正文与工具调用重建）。
const maxThreadStateBytes = 4 << 20

// pruneState 只为仍可能进入模型历史的最近六个用户轮次保留续轮状态。
func pruneState(t *ThreadDTO) {
	starts := []int{}
	for i, m := range t.Messages {
		if m.Role == "user" {
			starts = append(starts, i)
		}
	}
	keepFrom := 0
	if len(starts) > 6 {
		keepFrom = starts[len(starts)-6]
	}
	total := 0
	for i := len(t.Messages) - 1; i >= 0; i-- {
		if i < keepFrom || total+len(t.Messages[i].State) > maxThreadStateBytes {
			t.Messages[i].State = nil
			continue
		}
		total += len(t.Messages[i].State)
	}
}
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
	canvasName, err := s.engine.CheckCanvas(ctx, req.CanvasID)
	if err != nil {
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
	t := ThreadDTO{ID: newID(), Title: title, CanvasID: req.CanvasID, CanvasName: canvasName, Messages: []MessageDTO{}, CreatedAt: now, UpdatedAt: now}
	state.Threads = append(state.Threads, t)
	// 正在进行的对话不被上限清理；其余删除最久未使用（最后更新最早）的对话，同时间先删先建的。
	trimmed := 0
	for len(state.Threads) > threadLimit {
		index := -1
		for i, item := range state.Threads {
			if s.active[item.ID] != nil || item.ID == t.ID {
				continue
			}
			if index < 0 || item.UpdatedAt.Before(state.Threads[index].UpdatedAt) {
				index = i
			}
		}
		if index < 0 {
			return ThreadDTO{}, ErrBusy
		}
		delete(s.pendingUndone, state.Threads[index].ID)
		state.Threads = append(state.Threads[:index], state.Threads[index+1:]...)
		trimmed++
	}
	if err = s.repo.write(ctx, uid, state); err != nil {
		return ThreadDTO{}, err
	}
	t.Trimmed = trimmed
	return t, nil
}

// List 按最后使用时间倒序列出对话；query 非空时按标题和正文搜索，正文命中时附带片段。
func (s *service) List(ctx context.Context, query string) ([]ThreadDTO, error) {
	ctx = selfContext(ctx)
	uid, err := userID(ctx, false)
	if err != nil {
		return nil, err
	}
	query = strings.TrimSpace(query)
	if len([]rune(query)) > 100 {
		return nil, ErrInvalid
	}
	needle := lowerRunes(query)
	s.mu.Lock()
	state, err := s.repo.read(ctx, uid)
	s.mu.Unlock()
	if err != nil {
		return nil, err
	}
	out := []ThreadDTO{}
	for i := len(state.Threads) - 1; i >= 0; i-- {
		t := state.Threads[i]
		if len(needle) > 0 {
			match, ok := threadMatch(t, needle)
			if !ok {
				continue
			}
			t.Match = match
		}
		t.Messages = nil
		t.Summary = ""
		out = append(out, t)
	}
	// 稳定排序：最后更新相同时，后建的排在前面。
	slices.SortStableFunc(out, func(a, b ThreadDTO) int { return b.UpdatedAt.Compare(a.UpdatedAt) })
	s.fillCanvasNames(ctx, out)
	return out, nil
}

// fillCanvasNames 用画布当前名称覆盖保存的名称；读取失败时沿用保存值，不影响列表。
func (s *service) fillCanvasNames(ctx context.Context, threads []ThreadDTO) {
	if !slices.ContainsFunc(threads, func(t ThreadDTO) bool { return t.CanvasID != "" }) {
		return
	}
	names, err := s.engine.CanvasNames(ctx)
	if err != nil {
		return
	}
	for i := range threads {
		if name, ok := names[threads[i].CanvasID]; ok && name != "" {
			threads[i].CanvasName = name
		}
	}
}
func lowerRunes(text string) []rune {
	runes := []rune(text)
	for i, r := range runes {
		runes[i] = unicode.ToLower(r)
	}
	return runes
}
func indexRunes(text, needle []rune) int {
	for i := 0; i+len(needle) <= len(text); i++ {
		if slices.Equal(text[i:i+len(needle)], needle) {
			return i
		}
	}
	return -1
}

// threadMatch 先看标题，再从最新消息往前找用户和助手正文，返回命中处前后的片段。
func threadMatch(t ThreadDTO, needle []rune) (string, bool) {
	if indexRunes(lowerRunes(t.Title), needle) >= 0 {
		return "", true
	}
	for i := len(t.Messages) - 1; i >= 0; i-- {
		m := t.Messages[i]
		if m.Role != "user" && m.Role != "assistant" {
			continue
		}
		runes := []rune(m.Content)
		at := indexRunes(lowerRunes(m.Content), needle)
		if at < 0 {
			continue
		}
		start, end := max(0, at-20), min(len(runes), at+len(needle)+40)
		snippet := strings.Join(strings.Fields(string(runes[start:end])), " ")
		if start > 0 {
			snippet = "…" + snippet
		}
		if end < len(runes) {
			snippet += "…"
		}
		return snippet, true
	}
	return "", false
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
	t, err := s.get(ctx, uid, id)
	if err == nil {
		// 只用于显示：按钱包当前状态更新仍记为待核对的调用，不在读取时写入；下次发送时随对话保存。
		s.refreshPending(ctx, &t)
	}
	return publicThread(t), err
}

// trimThread 只保留最近 200 条消息。裁剪前把仍待核对的网站模型调用编号转存到 PendingCalls（只存编号与金额，
// 不保留被裁剪的正文），并累计裁剪掉的调用条数与记入金额，供之后按钱包结果更新和核对对话总额。
func trimThread(t *ThreadDTO) {
	if len(t.Messages) <= 200 {
		return
	}
	if t.Summary == "" {
		// 首次裁剪就开始计数，之后的裁剪统计是完整的；此前已裁剪过的旧对话无法补全。
		t.TrimCounted = true
	}
	known := map[string]bool{}
	for _, p := range t.PendingCalls {
		known[p.UsageID] = true
	}
	old := t.Messages[:len(t.Messages)-200]
	for _, m := range old {
		if m.Role == "user" || m.Role == "assistant" {
			t.Summary = bounded(t.Summary+"\n"+m.Role+": "+bounded(m.Content, 250), 4000)
		}
		if m.Role != "assistant" {
			continue
		}
		c := m.ModelCall
		if c == nil {
			t.TrimmedUntracked++
			continue
		}
		t.TrimmedCalls++
		t.TrimmedCostMicros += c.CostMicros
		if c.Pending && c.UsageID != "" && c.Source != "user" && !known[c.UsageID] {
			ref := *c
			ref.MessageID = m.ID
			t.PendingCalls = append(t.PendingCalls, ref)
			known[c.UsageID] = true
		}
	}
	t.Messages = t.Messages[len(t.Messages)-200:]
}
func (s *service) put(ctx context.Context, uid int64, t ThreadDTO) error {
	state, err := s.repo.read(ctx, uid)
	if err != nil {
		return err
	}
	t.UpdatedAt = time.Now().UTC()
	trimThread(&t)
	pruneState(&t)
	for i := range state.Threads {
		if state.Threads[i].ID == t.ID {
			// 运行中的副本不知道期间的撤销标记和改名，保存时并入，避免被覆盖。
			marks := map[string]bool{}
			for callID := range s.pendingUndone[t.ID] {
				marks[callID] = true
			}
			for _, m := range state.Threads[i].Messages {
				if m.Role == "tool" && m.Status == "undone" {
					marks[m.CallID] = true
				}
			}
			for j := range t.Messages {
				if t.Messages[j].Role == "tool" && marks[t.Messages[j].CallID] {
					t.Messages[j].Status = "undone"
					delete(s.pendingUndone[t.ID], t.Messages[j].CallID)
				}
			}
			if state.Threads[i].TitleSet && !t.TitleSet {
				t.Title, t.TitleSet = state.Threads[i].Title, true
			}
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
	delete(s.pendingUndone, id)
	return s.repo.write(ctx, uid, state)
}

// Rename 由用户手动命名对话；回答进行中不改名，避免与保存冲突。
func (s *service) Rename(ctx context.Context, id string, req RenameReq) error {
	ctx = selfContext(ctx)
	uid, err := userID(ctx, true)
	if err != nil {
		return err
	}
	title := strings.Join(strings.Fields(req.Title), " ")
	if title == "" || len([]rune(title)) > 60 {
		return ErrInvalid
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
	for i := range state.Threads {
		if state.Threads[i].ID == id {
			state.Threads[i].Title, state.Threads[i].TitleSet = title, true
			return s.repo.write(ctx, uid, state)
		}
	}
	return ErrNotFound
}

// MarkUndone 记录用户在画布上撤销了某次已应用的修改，供历史显示和下一轮告知模型。
func (s *service) MarkUndone(ctx context.Context, id string, req UndoneReq) error {
	ctx = selfContext(ctx)
	uid, err := userID(ctx, true)
	if err != nil {
		return err
	}
	if req.CallID == "" || len(req.CallID) > 128 {
		return ErrInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state, err := s.repo.read(ctx, uid)
	if err != nil {
		return err
	}
	index := slices.IndexFunc(state.Threads, func(t ThreadDTO) bool { return t.ID == id })
	if index < 0 {
		return ErrNotFound
	}
	t := &state.Threads[index]
	edit := slices.ContainsFunc(t.Messages, func(m MessageDTO) bool {
		return slices.ContainsFunc(m.Calls, func(c chat.Call) bool { return c.ID == req.CallID && c.Name == "canvas.apply_commands" })
	})
	if !edit {
		return ErrNotFound
	}
	for i := range t.Messages {
		if t.Messages[i].Role == "tool" && t.Messages[i].CallID == req.CallID {
			if t.Messages[i].Status == "undone" {
				return nil
			}
			t.Messages[i].Status = "undone"
			return s.repo.write(ctx, uid, state)
		}
	}
	// 回执还在运行中的副本里，先记下，下次保存时并入。
	if r := s.active[id]; r != nil && r.uid == uid {
		if s.pendingUndone == nil {
			s.pendingUndone = map[string]map[string]bool{}
		}
		if s.pendingUndone[id] == nil {
			s.pendingUndone[id] = map[string]bool{}
		}
		s.pendingUndone[id][req.CallID] = true
		return nil
	}
	return ErrNotFound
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
	// 管理员白名单只限制网站模型；本人自建模型不受影响（来源由服务器按所有权判断）。
	if len(settings.Models) > 0 {
		models = slices.DeleteFunc(models, func(m chat.ModelInfo) bool { return m.Source != "user" && !slices.Contains(settings.Models, m.Ref) })
	}
	skills, tools, _ := s.registry.enabled(page, mode, settings)
	available, err := s.engine.AvailableBalance(ctx)
	if err != nil {
		return CatalogDTO{}, err
	}
	return CatalogDTO{Available: available, Skills: skills, Tools: tools, Models: models, DefaultModel: settings.DefaultModel, CostLimitMicros: settings.CostLimitMicros, ThreadLimit: threadLimit}, nil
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
	if v.CostLimitMicros < 1 || v.CostLimitMicros > 100000000 || len(v.Models) > 500 || v.CallReserveMicros != 0 && (v.CallReserveMicros < 10000 || v.CallReserveMicros > 100000000) {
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

// historyWindowStart 返回原文窗口起始的用户轮次下标：共 n 轮时并入摘要的轮数是 6 的倍数，原文保留 6～11 轮。
func historyWindowStart(n int) int {
	if n <= 6 {
		return 0
	}
	return (n - 6) / 6 * 6
}

// withTurnData 把本轮的页面摘要等数据附在最后一条用户提问后（只用于本次请求，不写入对话）。
func withTurnData(messages []chat.Message, data string) []chat.Message {
	if data == "" {
		return messages
	}
	for i := len(messages) - 1; i >= 0; i-- {
		if messages[i].Role == "user" {
			messages[i].Content += data
			break
		}
	}
	return messages
}

// promptCacheKey 是对话级的提示词缓存标识：只含用户与对话编号的摘要，不含正文。
func promptCacheKey(uid int64, threadID string) string {
	sum := sha256.Sum256([]byte(fmt.Sprintf("agent:%d:%s", uid, threadID)))
	return "agent-" + hex.EncodeToString(sum[:12])
}

func history(t ThreadDTO) []chat.Message {
	messages := []chat.Message{}
	// 原文保留最近 6～11 轮，更早的并入摘要；当前轮的工具往返始终保持完整。
	// 窗口每 6 轮才整体前移一次，摘要与较早历史在这期间逐字不变，便于复用上游提示词缓存。
	starts := []int{}
	for i, m := range t.Messages {
		if m.Role == "user" {
			starts = append(starts, i)
		}
	}
	start := len(t.Messages)
	if len(starts) > 0 {
		start = starts[historyWindowStart(len(starts))]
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
		content := m.Content
		if m.Role == "tool" && m.Status == "undone" {
			content += "\n" + undoneNote
		}
		messages = append(messages, chat.Message{Role: m.Role, Content: content, Calls: m.Calls, CallID: m.CallID, State: m.State})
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
	canvasName := ""
	if req.CanvasID != "" {
		if canvasName, err = s.engine.CheckCanvas(ctx, req.CanvasID); err != nil {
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
	// 本人模型使用自己的 Key，不产生本站费用：不受对话费用上限限制。来源取自服务器目录，不信任客户端。
	personal := model.Source == "user"
	free := model.PriceDescription != nil && model.PriceDescription.Status == "free"
	s.mu.Lock()
	t, err := s.get(ctx, uid, id)
	if err != nil {
		s.mu.Unlock()
		return err
	}
	// 对话固定属于创建它的画布，不在其他画布继续（未关联画布的旧对话除外）。
	if t.CanvasID != "" && t.CanvasID != req.CanvasID {
		s.mu.Unlock()
		return ErrCanvas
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
	// 先按钱包当前状态更新已核对完的调用，再判断费用上限（随本次发送一起保存）。
	s.refreshPending(ctx, &t)
	if !personal && !free && t.CostMicros >= catalog.CostLimitMicros {
		s.mu.Unlock()
		return ErrLimit
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	active := &activeRun{ctx: ctx, uid: uid, id: newID(), cancel: cancel, results: make(chan ToolResultReq, 1)}
	ctx = rating.WithOperation(ctx, "agent:"+active.id)
	s.active[id] = active
	t.Model = req.Model
	t.CanvasID = req.CanvasID
	if canvasName != "" {
		t.CanvasName = canvasName
	}
	if len(t.Messages) == 0 && !t.TitleSet {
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
			emit(EventDTO{Type: "error", Text: publicError(err), Code: publicCode(err)})
			if len(t.Messages) > 0 && t.Messages[len(t.Messages)-1].Role == "assistant" {
				t.Messages[len(t.Messages)-1].Status = "interrupted"
			}
			t.Messages = append(t.Messages, MessageDTO{ID: newID(), Role: "assistant", Content: publicError(err), Status: "interrupted", Code: publicCode(err), CreatedAt: time.Now().UTC()})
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
		delete(s.pendingUndone, id)
		s.mu.Unlock()
		_ = s.engine.RecordTools(finishCtx, req.Model, toolNames, status)
		if saveErr != nil && err == nil {
			err = saveErr
			emit(EventDTO{Type: "error", Text: "对话保存失败，请重新加载核对"})
		}
		public := publicThread(t)
		emit(EventDTO{Type: "done", Thread: &public, RunID: active.id})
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
	// 每轮变化的页面摘要与文档摘录附在本轮提问后面，不放进系统提示词：
	// 系统提示词、工具定义与较早的历史保持逐字不变，上游提示词缓存才能复用。
	turnData := ""
	if len(req.Context) > 0 && json.Valid(req.Context) {
		turnData += "\n" + dataText("页面摘要："+string(req.Context))
	}
	if !model.Capabilities.Tools && len(req.Docs) > 0 && json.Valid(req.Docs) {
		turnData += "\n" + dataText("已检索使用文档："+string(req.Docs))
	}
	cacheKey := promptCacheKey(uid, t.ID)
	remaining := s.computeTimeout
	calls, invalidRounds, round := 0, 0, 0
	seenCalls := map[string]bool{}
	var priceSnapshot *rating.Version
	var priceSnapshots map[string]rating.Version
	for {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if remaining <= 0 {
			return errs.New(150010, "本轮模型运行已达到5分钟上限")
		}
		if !personal && !free && t.CostMicros >= settings.CostLimitMicros {
			return ErrLimit
		}
		messages := withTurnData(history(t), turnData)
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
		if priceSnapshot != nil {
			callCtx = rating.WithSnapshot(callCtx, *priceSnapshot)
		}
		if priceSnapshots != nil {
			callCtx = chat.WithPriceSnapshots(callCtx, priceSnapshots)
		}
		round++
		// 使用记录关联到对话、这条助手消息和本轮第几次调用（只含编号）。
		callCtx = chat.WithTrace(callCtx, chat.Trace{ThreadID: t.ID, MessageID: assistant.ID, Round: round})
		started := time.Now()
		result, callErr := s.engine.Stream(callCtx, req.Model, chat.Request{System: system, Messages: messages, Tools: specs, CacheKey: cacheKey}, settings.CostLimitMicros-t.CostMicros, func(ev chat.Event) {
			if ev.Type == "text_delta" {
				t.Messages[last].Content += ev.Text
				emit(EventDTO{Type: ev.Type, Text: ev.Text, RunID: active.id})
			}
		})
		remaining -= time.Since(started)
		if result.PriceSnapshot != nil && priceSnapshot == nil {
			priceSnapshot = result.PriceSnapshot
		}
		if priceSnapshots == nil && len(result.PriceSnapshots) > 0 {
			priceSnapshots = result.PriceSnapshots
		}
		callCancel()
		// 每次模型调用独立计费：已结算与待核对分开累计，切换模型或个人模型都不清空之前的费用。
		t.CostMicros += result.CostMicros
		if result.Pending {
			t.PendingMicros += result.CostMicros
		} else {
			t.SettledMicros += result.CostMicros
		}
		t.Pending = t.Pending || result.Pending && result.CostMicros > 0
		source := "site"
		if personal {
			source = "user"
		}
		inputTokens, outputTokens := result.Usage.Counts()
		t.Messages[last].ModelCall = &ModelCallDTO{UsageID: result.UsageID, Model: req.Model, Source: source, Round: round, At: started.UTC(), CostMicros: result.CostMicros, Pending: result.Pending && result.CostMicros > 0, InputTokens: inputTokens, OutputTokens: outputTokens}
		if c := *t.Messages[last].ModelCall; c.Pending && c.UsageID != "" && source != "user" {
			// 未决调用另存对话级引用，消息之后被裁剪也能按钱包结果更新。
			c.MessageID = assistant.ID
			t.PendingCalls = append(t.PendingCalls, c)
		}
		if callErr != nil {
			return callErr
		}
		t.Messages[last].Content = result.Message.Content
		t.Messages[last].Calls = result.Message.Calls
		t.Messages[last].State = result.Message.State
		t.Messages[last].Status = "running"
		if len(result.Message.Calls) == 0 {
			t.Messages[last].Status = "done"
			return nil
		}
		// 一轮中全部调用先校验：超额或调用编号缺失、重复时不执行任何一个；
		// 工具不存在或参数不合法时不执行该调用，把具体原因作为结果回给模型改正，连续两次全部不合法才中断。
		if calls+len(result.Message.Calls) > 12 {
			return errs.New(150011, "本轮工具调用已达到12次上限")
		}
		problems := map[string]string{}
		for _, c := range result.Message.Calls {
			if c.ID == "" || seenCalls[c.ID] {
				return ErrTool
			}
			seenCalls[c.ID] = true
			tool, ok := available[c.Name]
			if !ok {
				problems[c.ID] = "当前模式没有名为 " + bounded(c.Name, 64) + " 的工具，只能使用已提供的工具"
				continue
			}
			if err := s.registry.validateCall(tool, c.Arguments); err != nil {
				problems[c.ID] = callProblem(err)
			}
		}
		if len(problems) == len(result.Message.Calls) {
			if invalidRounds++; invalidRounds >= 2 {
				return ErrToolLoop
			}
		} else {
			invalidRounds = 0
		}
		for _, c := range result.Message.Calls {
			calls++
			if problem, bad := problems[c.ID]; bad {
				value, _ := json.Marshal(map[string]string{"error": "工具调用未执行：" + problem + "。请修正后重试。"})
				t.Messages = append(t.Messages, MessageDTO{ID: newID(), Role: "tool", CallID: c.ID, Content: dataText(string(value)), CreatedAt: time.Now().UTC()})
				emit(EventDTO{Type: "tool_rejected", Call: &c, Text: problem, RunID: active.id})
				continue
			}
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
		return ErrRemain.Message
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

// publicCode 是前端区分处理方式用的业务错误码（如费用上限时提示新建对话）；其他错误为 0。
func publicCode(err error) int {
	if errors.Is(err, chat.ErrCostLimit) {
		return ErrRemain.Code
	}
	var business *errs.Error
	if errors.As(err, &business) {
		return business.Code
	}
	return 0
}
