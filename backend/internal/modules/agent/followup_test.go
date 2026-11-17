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
	"time"
)

// 发送前被拒绝（这里是对话费用已到上限）：只发 rejected 事件和业务码，不发 done，也不保存用户消息。
func TestRejectedSendEmitsRejectedEventWithoutSaving(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	thread.CostMicros = 1000000
	s.mu.Lock()
	_ = s.put(ctx, 1, thread)
	s.mu.Unlock()
	h := handler{s: s}
	raw, _ := json.Marshal(sendReq())
	r := httptest.NewRequest("POST", "/api/agent/threads/"+thread.ID+"/messages", bytes.NewReader(raw)).WithContext(ctx)
	r.SetPathValue("id", thread.ID)
	w := httptest.NewRecorder()
	h.send(w, r)
	body := w.Body.String()
	if !strings.Contains(body, `"type":"rejected"`) || !strings.Contains(body, `"code":150006`) || !strings.Contains(body, ErrLimit.Message) || strings.Contains(body, `"type":"done"`) || strings.Contains(body, `"type":"error"`) {
		t.Fatal(body)
	}
	saved, _ := s.Get(ctx, thread.ID)
	if len(saved.Messages) != 0 || engine.calls.Load() != 0 {
		t.Fatal("rejected send saved a message or called the model", saved.Messages)
	}
	if publicError(chat.ErrCostLimit) != ErrRemain.Message || publicCode(chat.ErrCostLimit) != ErrRemain.Code || publicCode(errors.New("x")) != 0 {
		t.Fatal("cost-limit mapping")
	}
}

// 已受理的一轮失败时仍发 error + done，且不再追加 rejected。
func TestAcceptedFailureKeepsErrorAndDone(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	engine.invoke = func(context.Context, chat.Request, int64, func(chat.Event)) (chat.Result, error) {
		return chat.Result{}, chat.ErrCostLimit
	}
	h := handler{s: s}
	raw, _ := json.Marshal(sendReq())
	r := httptest.NewRequest("POST", "/api/agent/threads/"+thread.ID+"/messages", bytes.NewReader(raw)).WithContext(ctx)
	r.SetPathValue("id", thread.ID)
	w := httptest.NewRecorder()
	h.send(w, r)
	body := w.Body.String()
	if !strings.Contains(body, `"type":"error"`) || !strings.Contains(body, `"code":150013`) || !strings.Contains(body, ErrRemain.Message) || !strings.Contains(body, `"type":"done"`) || strings.Contains(body, `"type":"rejected"`) || strings.Count(body, `"type":"error"`) != 1 {
		t.Fatal(body)
	}
	saved, err := s.Get(ctx, thread.ID)
	if err != nil || len(saved.Messages) == 0 || saved.Messages[len(saved.Messages)-1].Code != ErrRemain.Code {
		t.Fatal("费用错误码必须随消息保存，重新打开时仍可提示新建对话", saved.Messages, err)
	}
}

// 参数不合法或工具不存在：不执行，把具体原因回给模型，模型改正后本轮正常完成。
func TestInvalidToolCallReasonGoesBackToModel(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	round := 0
	var seen []string
	engine.invoke = func(_ context.Context, r chat.Request, _ int64, _ func(chat.Event)) (chat.Result, error) {
		round++
		switch round {
		case 1:
			return chat.Result{Message: chat.Message{Role: "assistant", Calls: []chat.Call{
				{ID: "bad", Name: "docs.search", Arguments: json.RawMessage(`{"query":1}`)},
				{ID: "missing", Name: "canvas.apply_commands", Arguments: json.RawMessage(`{"commands":[]}`)},
			}}}, nil
		case 2:
			for _, m := range r.Messages {
				if m.Role == "tool" {
					seen = append(seen, m.Content)
				}
			}
			return chat.Result{Message: chat.Message{Role: "assistant", Calls: []chat.Call{{ID: "good", Name: "docs.search", Arguments: json.RawMessage(`{"query":"连线"}`)}}}}, nil
		default:
			return chat.Result{Message: chat.Message{Role: "assistant", Content: "改正后完成"}}, nil
		}
	}
	rejected, dispatched := []string{}, 0
	err := s.Run(ctx, thread.ID, sendReq(), func(e EventDTO) {
		if e.Type == "tool_rejected" {
			rejected = append(rejected, e.Call.ID+":"+e.Text)
		}
		if e.Type == "tool_call" {
			dispatched++
			_ = s.ToolResult(ctx, thread.ID, ToolResultReq{RunID: e.RunID, CallID: e.Call.ID, Result: json.RawMessage(`{"sections":[]}`)})
		}
	})
	if err != nil || dispatched != 1 || len(rejected) != 2 {
		t.Fatal(err, dispatched, rejected)
	}
	if !strings.Contains(rejected[0], "query 应为文字") || !strings.Contains(rejected[1], "当前模式没有名为 canvas.apply_commands 的工具") {
		t.Fatal(rejected)
	}
	if len(seen) != 2 || !strings.Contains(seen[0], "工具调用未执行：query 应为文字") {
		t.Fatal("model did not receive the reasons", seen)
	}
	saved, _ := s.Get(ctx, thread.ID)
	if last := saved.Messages[len(saved.Messages)-1]; last.Content != "改正后完成" || last.Status != "done" {
		t.Fatal(last)
	}
}

// 连续两次全部不合法才中断；调用编号重复仍按协议错误立即中断。
func TestRepeatedInvalidToolCallsStopTheRound(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	round := 0
	engine.invoke = func(context.Context, chat.Request, int64, func(chat.Event)) (chat.Result, error) {
		round++
		return chat.Result{Message: chat.Message{Role: "assistant", Calls: []chat.Call{{ID: "bad-" + string(rune('a'+round)), Name: "docs.search", Arguments: json.RawMessage(`{}`)}}}}, nil
	}
	if err := s.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}); !errors.Is(err, ErrToolLoop) || round != 2 {
		t.Fatal(err, round)
	}
	reason := callProblem(validateJSON(s.registry.tools["docs.search"].Input, json.RawMessage(`{"query":"a","extra":true}`)))
	if reason != "不支持字段 extra" {
		t.Fatal(reason)
	}
	if reason = callProblem(validateCommands(json.RawMessage(`{"commands":[{"type":"connect","from":"a"}]}`))); reason != "commands[0]（connect）缺少字段 to" {
		t.Fatal(reason)
	}
	if !errors.Is(validateCommands(json.RawMessage(`{"commands":[{"type":"explode"}]}`)), ErrTool) {
		t.Fatal("argument problems must still match ErrTool")
	}
}

// 列表按最后使用时间排序；搜索标题和正文，正文命中返回片段；上限清理删除最久未使用的对话。
func TestThreadListOrderSearchAndTrim(t *testing.T) {
	s, _, ctx, first := fixture(t)
	second, _ := s.Create(ctx, CreateReq{})
	time.Sleep(2 * time.Millisecond)
	req := sendReq()
	req.Content = "请帮我检查镜头 3 的分镜描述是否完整"
	if err := s.Run(ctx, first.ID, req, func(EventDTO) {}); err != nil {
		t.Fatal(err)
	}
	list, err := s.List(ctx, "")
	if err != nil || len(list) != 2 || list[0].ID != first.ID || list[1].ID != second.ID {
		t.Fatal("recently used thread should come first", list, err)
	}
	found, err := s.List(ctx, "分镜描述")
	if err != nil || len(found) != 1 || found[0].ID != first.ID || found[0].Match != "" {
		t.Fatal("title match", found, err)
	}
	found, _ = s.List(ctx, "回答")
	if len(found) != 1 || found[0].Match != "回答" {
		t.Fatal("content match snippet", found)
	}
	if found, _ = s.List(ctx, "不存在的词"); len(found) != 0 {
		t.Fatal(found)
	}
	if _, err = s.List(ctx, strings.Repeat("长", 101)); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
	for i := 0; i < 98; i++ {
		if _, err = s.Create(ctx, CreateReq{}); err != nil {
			t.Fatal(err)
		}
	}
	created, err := s.Create(ctx, CreateReq{})
	if err != nil || created.Trimmed != 1 {
		t.Fatal("trim count", created.Trimmed, err)
	}
	if _, err = s.Get(ctx, second.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal("least recently used thread should be trimmed")
	}
	if _, err = s.Get(ctx, first.ID); err != nil {
		t.Fatal("recently used thread was trimmed", err)
	}
	if catalog, _ := s.Catalog(ctx, "storyboard-flow", "ask"); catalog.ThreadLimit != 100 {
		t.Fatal(catalog.ThreadLimit)
	}
}

// 改名：清理空白、限制长度，手动命名后首条消息不再覆盖；回答中不能改名。
func TestRenameKeepsManualTitle(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	if err := s.Rename(ctx, thread.ID, RenameReq{Title: "  镜头\n整理  "}); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "   ", strings.Repeat("名", 61)} {
		if err := s.Rename(ctx, thread.ID, RenameReq{Title: bad}); !errors.Is(err, ErrInvalid) {
			t.Fatal(bad, err)
		}
	}
	if err := s.Rename(ctx, "missing", RenameReq{Title: "x"}); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	entered, release := make(chan struct{}), make(chan struct{})
	engine.invoke = func(context.Context, chat.Request, int64, func(chat.Event)) (chat.Result, error) {
		close(entered)
		<-release
		return chat.Result{Message: chat.Message{Role: "assistant", Content: "好"}}, nil
	}
	done := make(chan error, 1)
	go func() { done <- s.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}) }()
	<-entered
	if err := s.Rename(ctx, thread.ID, RenameReq{Title: "运行中"}); !errors.Is(err, ErrBusy) {
		t.Fatal(err)
	}
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	saved, _ := s.Get(ctx, thread.ID)
	if saved.Title != "镜头 整理" || !saved.TitleSet {
		t.Fatal(saved.Title)
	}
	if ro := ctxutil.WithReadOnly(ctx, true); !errors.Is(s.Rename(ro, thread.ID, RenameReq{Title: "x"}), ErrReadOnly) {
		t.Fatal("read-only rename")
	}
}

func operateReq() SendReq {
	req := sendReq()
	req.Mode = "operate"
	return req
}

// 撤销标记：结束后标记直接落盘；运行中回执未落盘时先记下，保存时并入；下一轮告诉模型修改已撤销。
func TestMarkUndoneRecordsUndoForHistoryAndModel(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	round := 0
	var pendingErr, storedErr error
	edit := func(id string) chat.Result {
		return chat.Result{Message: chat.Message{Role: "assistant", Calls: []chat.Call{{ID: id, Name: "canvas.apply_commands", Arguments: json.RawMessage(`{"commands":[{"type":"arrange"}]}`)}}}}
	}
	engine.invoke = func(_ context.Context, r chat.Request, _ int64, _ func(chat.Event)) (chat.Result, error) {
		round++
		switch round {
		case 1:
			return edit("edit-1"), nil
		case 2:
			return edit("edit-2"), nil
		}
		// edit-2 的回执已保存，运行中的副本稍后仍会整体保存，标记不能被覆盖。
		storedErr = s.MarkUndone(ctx, thread.ID, UndoneReq{CallID: "edit-2"})
		return chat.Result{Message: chat.Message{Role: "assistant", Content: "已整理"}}, nil
	}
	err := s.Run(ctx, thread.ID, operateReq(), func(e EventDTO) {
		if e.Type == "tool_call" {
			_ = s.ToolResult(ctx, thread.ID, ToolResultReq{RunID: e.RunID, CallID: e.Call.ID, Result: json.RawMessage(`{"undoId":"u1"}`)})
			if e.Call.ID == "edit-1" {
				// 回执刚交给运行中的一轮、尚未保存时用户点了撤销。
				pendingErr = s.MarkUndone(ctx, thread.ID, UndoneReq{CallID: "edit-1"})
			}
		}
	})
	if err != nil || pendingErr != nil || storedErr != nil {
		t.Fatal(err, pendingErr, storedErr)
	}
	saved, _ := s.Get(ctx, thread.ID)
	undone := map[string]bool{}
	for _, m := range saved.Messages {
		if m.Role == "tool" {
			undone[m.CallID] = m.Status == "undone"
		}
	}
	if !undone["edit-1"] || !undone["edit-2"] || len(s.pendingUndone[thread.ID]) != 0 {
		t.Fatal("undo marks were not kept", undone)
	}
	if err = s.MarkUndone(ctx, thread.ID, UndoneReq{CallID: "edit-1"}); err != nil {
		t.Fatal("repeat mark should be idempotent", err)
	}
	found := false
	for _, m := range history(saved) {
		if m.Role == "tool" && strings.Contains(m.Content, undoneNote) {
			found = true
		}
	}
	if !found {
		t.Fatal("model history does not mention the undo")
	}
	if err = s.MarkUndone(ctx, thread.ID, UndoneReq{CallID: "unknown"}); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if err = s.MarkUndone(ctx, thread.ID, UndoneReq{}); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
}

// 对话固定属于创建时的画布：在其他画布发送被拒绝且不保存；列表显示画布当前名称。
func TestThreadStaysOnItsCanvas(t *testing.T) {
	s, engine, ctx, _ := fixture(t)
	thread, err := s.Create(ctx, CreateReq{CanvasID: "wf-a"})
	if err != nil || thread.CanvasName != "画布 wf-a" {
		t.Fatal(thread, err)
	}
	req := sendReq()
	req.CanvasID = "wf-b"
	if err = s.Run(ctx, thread.ID, req, func(EventDTO) {}); !errors.Is(err, ErrCanvas) || engine.calls.Load() != 0 {
		t.Fatal(err)
	}
	saved, _ := s.Get(ctx, thread.ID)
	if len(saved.Messages) != 0 || saved.CanvasID != "wf-a" {
		t.Fatal("other canvas changed the thread", saved)
	}
	req.CanvasID = "wf-a"
	if err = s.Run(ctx, thread.ID, req, func(EventDTO) {}); err != nil {
		t.Fatal(err)
	}
	list, _ := s.List(ctx, "")
	for _, item := range list {
		if item.ID == thread.ID && item.CanvasName != "改名后的画布 A" {
			t.Fatal(item.CanvasName)
		}
	}
}
