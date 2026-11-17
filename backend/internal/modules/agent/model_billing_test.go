package agent

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
)

// personalEngine 在网站模型之外提供一个本人自建模型；本人模型调用不产生本站费用（与真实引擎一致）。
type personalEngine struct {
	*fakeEngine
	personalCalls int
}

func (e *personalEngine) Models(ctx context.Context) ([]chat.ModelInfo, error) {
	list, _ := e.fakeEngine.Models(ctx)
	return append(list, chat.ModelInfo{Ref: "user:mine", Name: "我的模型", Source: "user", Capabilities: chat.Capabilities{Tools: true}}), nil
}
func (e *personalEngine) Stream(ctx context.Context, ref string, r chat.Request, budget int64, emit func(chat.Event)) (chat.Result, error) {
	if ref == "user:mine" {
		e.personalCalls++
		return chat.Result{Message: chat.Message{Role: "assistant", Content: "个人模型回答"}}, nil
	}
	return e.fakeEngine.Stream(ctx, ref, r, budget, emit)
}

func personalFixture(t *testing.T) (*service, *personalEngine, context.Context, ThreadDTO) {
	t.Helper()
	engine := &personalEngine{fakeEngine: &fakeEngine{}}
	module, err := New(t.TempDir(), nil, engine)
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	thread, err := module.svc.Create(ctx, CreateReq{})
	if err != nil {
		t.Fatal(err)
	}
	return module.svc, engine, ctx, thread
}

// 平台白名单与对话费用上限只约束网站模型：本人模型仍在目录中，费用到上限后仍可发送且不新增费用；网站模型照常拦截。
func TestPersonalModelsSkipPlatformWhitelistAndCostLimit(t *testing.T) {
	s, engine, ctx, thread := personalFixture(t)
	save := func(v SettingsDTO) {
		current, _ := s.repo.settings(ctx)
		v.Revision = current.Revision + 1
		if err := s.repo.saveSettings(ctx, v); err != nil {
			t.Fatal(err)
		}
	}
	settings := defaultSettings()
	settings.Models = []string{"test"}
	save(settings)
	catalog, err := s.Catalog(ctx, "storyboard-flow", "ask")
	if err != nil {
		t.Fatal(err)
	}
	refs := []string{}
	for _, m := range catalog.Models {
		refs = append(refs, m.Ref)
	}
	if strings.Join(refs, ",") != "test,user:mine" {
		t.Fatal("whitelist must not filter the user's own models", refs)
	}
	settings.Models = []string{"other-platform-model"}
	save(settings)
	if catalog, _ = s.Catalog(ctx, "storyboard-flow", "ask"); len(catalog.Models) != 1 || catalog.Models[0].Ref != "user:mine" {
		t.Fatal("platform model outside the whitelist must be hidden", catalog.Models)
	}
	settings.Models = nil
	save(settings)
	thread.CostMicros, thread.SettledMicros = settings.CostLimitMicros, settings.CostLimitMicros
	s.mu.Lock()
	_ = s.put(ctx, 1, thread)
	s.mu.Unlock()
	if err = s.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}); !errors.Is(err, ErrLimit) {
		t.Fatal("platform model must stop at the cost limit", err)
	}
	req := sendReq()
	req.Model = "user:mine"
	if err = s.Run(ctx, thread.ID, req, func(EventDTO) {}); err != nil || engine.personalCalls != 1 {
		t.Fatal("personal model blocked by the platform cost limit", err, engine.personalCalls)
	}
	saved, _ := s.Get(ctx, thread.ID)
	if saved.CostMicros != settings.CostLimitMicros || saved.SettledMicros != settings.CostLimitMicros || saved.PendingMicros != 0 {
		t.Fatal("personal call must neither add site cost nor clear previous cost", saved.CostMicros, saved.SettledMicros, saved.PendingMicros)
	}
	if last := saved.Messages[len(saved.Messages)-1]; last.Content != "个人模型回答" {
		t.Fatal(last)
	}
	// 伪造本人模型引用不能调用：目录里没有的引用一律拒绝，不会落到网站模型或他人模型上。
	req.Model = "user:someone-else"
	if err = s.Run(ctx, thread.ID, req, func(EventDTO) {}); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
}

// 续轮状态：随助手消息保存在服务器，下一轮原样交给模型；对外返回的对话与 done 事件都不包含状态。
// 费用：已结算与待核对分别累计。
func TestContinuationStateIsPrivateAndCostsAreSplit(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	state := json.RawMessage(`{"protocol":"messages","model":"m","items":[{"type":"thinking","thinking":"","signature":"SIG"}]}`)
	var replayed json.RawMessage
	round := 0
	engine.invoke = func(_ context.Context, r chat.Request, _ int64, _ func(chat.Event)) (chat.Result, error) {
		round++
		if round == 1 {
			return chat.Result{Message: chat.Message{Role: "assistant", Calls: []chat.Call{{ID: "c1", Name: "docs.search", Arguments: json.RawMessage(`{"query":"x"}`)}}, State: state}, CostMicros: 10}, nil
		}
		for _, m := range r.Messages {
			if m.Role == "assistant" && len(m.State) > 0 {
				replayed = m.State
			}
		}
		return chat.Result{Message: chat.Message{Role: "assistant", Content: "完成"}, CostMicros: 25, Pending: true}, nil
	}
	h := handler{s: s}
	raw, _ := json.Marshal(sendReq())
	r := httptest.NewRequest("POST", "/api/agent/threads/"+thread.ID+"/messages", bytes.NewReader(raw)).WithContext(ctx)
	r.SetPathValue("id", thread.ID)
	w := &toolResultWriter{ResponseRecorder: httptest.NewRecorder(), s: s, ctx: ctx, thread: thread.ID}
	h.send(w, r)
	if !bytes.Equal(replayed, state) {
		t.Fatal("state not replayed to the model", string(replayed))
	}
	if strings.Contains(w.Body.String(), "SIG") || strings.Contains(w.Body.String(), `"state"`) {
		t.Fatal("state leaked to the browser", w.Body.String())
	}
	s.mu.Lock()
	internal, _ := s.get(ctx, 1, thread.ID)
	s.mu.Unlock()
	kept := false
	for _, m := range internal.Messages {
		kept = kept || bytes.Equal(m.State, state)
	}
	if !kept {
		t.Fatal("state not saved on the server")
	}
	public, _ := s.Get(ctx, thread.ID)
	for _, m := range public.Messages {
		if len(m.State) > 0 {
			t.Fatal("Get returned private state")
		}
	}
	if public.CostMicros != 35 || public.SettledMicros != 10 || public.PendingMicros != 25 || !public.Pending {
		t.Fatal("cost split", public.CostMicros, public.SettledMicros, public.PendingMicros, public.Pending)
	}
}

// toolResultWriter 在收到 tool_call 事件时立即回传结果，模拟浏览器执行工具。
type toolResultWriter struct {
	*httptest.ResponseRecorder
	s      *service
	ctx    context.Context
	thread string
}

func (w *toolResultWriter) Write(p []byte) (int, error) {
	n, err := w.ResponseRecorder.Write(p)
	text := string(p)
	if strings.Contains(text, `"type":"tool_call"`) {
		var ev EventDTO
		if json.Unmarshal([]byte(strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(text), "data:"))), &ev) == nil && ev.Call != nil {
			_ = w.s.ToolResult(w.ctx, w.thread, ToolResultReq{RunID: ev.RunID, CallID: ev.Call.ID, Result: json.RawMessage(`{"sections":[]}`)})
		}
	}
	return n, err
}

// 历史裁剪：只为最近六个用户轮次保留续轮状态。
func TestPruneStateKeepsRecentTurnsOnly(t *testing.T) {
	thread := ThreadDTO{}
	for i := 0; i < 8; i++ {
		thread.Messages = append(thread.Messages, MessageDTO{Role: "user", Content: "q"}, MessageDTO{Role: "assistant", Content: "a", State: json.RawMessage(`{"protocol":"responses","model":"m"}`)})
	}
	pruneState(&thread)
	kept := 0
	for i, m := range thread.Messages {
		if len(m.State) > 0 {
			kept++
			if i < 4 {
				t.Fatal("old turn kept state", i)
			}
		}
	}
	if kept != 6 {
		t.Fatal(kept)
	}
}
