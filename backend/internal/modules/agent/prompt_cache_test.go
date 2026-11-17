package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"backend/internal/pkg/chat"
)

// 稳定前缀：每轮变化的页面摘要附在本轮提问后，系统提示词逐字不变；对话级缓存键稳定且不含对话编号原文；
// 页面摘要只用于本次请求，不写入保存的对话。
func TestAgentRequestsKeepAStablePrefixForPromptCaching(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	var requests []chat.Request
	engine.invoke = func(_ context.Context, r chat.Request, _ int64, _ func(chat.Event)) (chat.Result, error) {
		requests = append(requests, r)
		return chat.Result{Message: chat.Message{Role: "assistant", Content: "好的"}}, nil
	}
	for i, page := range []string{`{"canvas":"A","selected":1}`, `{"canvas":"A","selected":2}`} {
		req := sendReq()
		req.Content = fmt.Sprintf("第 %d 个问题", i+1)
		req.Context = json.RawMessage(page)
		if err := s.Run(ctx, thread.ID, req, func(EventDTO) {}); err != nil {
			t.Fatal(err)
		}
	}
	if len(requests) != 2 {
		t.Fatal("expected two model calls", len(requests))
	}
	first, second := requests[0], requests[1]
	if first.System != second.System || strings.Contains(first.System, "页面摘要") {
		t.Fatal("system prompt must stay identical and free of per-turn page data")
	}
	if first.CacheKey == "" || first.CacheKey != second.CacheKey || strings.Contains(first.CacheKey, thread.ID) {
		t.Fatal("cache key must be stable per conversation and must not expose the thread id", first.CacheKey, second.CacheKey)
	}
	last := second.Messages[len(second.Messages)-1]
	if last.Role != "user" || !strings.HasPrefix(last.Content, "第 2 个问题") || !strings.Contains(last.Content, `"selected":2`) {
		t.Fatal("page summary must follow the current question", last.Content)
	}
	if !strings.HasPrefix(second.Messages[0].Content, "第 1 个问题") || strings.Contains(second.Messages[0].Content, "页面摘要") {
		t.Fatal("earlier questions are replayed without their old page summary", second.Messages[0].Content)
	}
	saved, _ := s.Get(ctx, thread.ID)
	for _, m := range saved.Messages {
		if strings.Contains(m.Content, "页面摘要") {
			t.Fatal("page summary was saved into the conversation")
		}
	}
}

// 历史窗口每 6 轮整体前移一次：原文保留 6～11 轮，期间摘要与较早历史不变。
func TestHistoryWindowMovesInSixTurnSteps(t *testing.T) {
	for n, want := range map[int]int{1: 0, 6: 0, 7: 0, 11: 0, 12: 6, 17: 6, 18: 12, 23: 12} {
		if got := historyWindowStart(n); got != want {
			t.Fatal("window start", n, got, want)
		}
	}
	thread := ThreadDTO{}
	add := func(i int) {
		thread.Messages = append(thread.Messages, MessageDTO{Role: "user", Content: fmt.Sprintf("问%d", i)}, MessageDTO{Role: "assistant", Content: fmt.Sprintf("答%d", i)})
	}
	for i := 1; i <= 11; i++ {
		add(i)
	}
	if request := history(thread); request[0].Content != "问1" || len(request) != 22 {
		t.Fatal("up to 11 turns stay verbatim without a summary", len(request), request[0].Content)
	}
	add(12)
	twelve := history(thread)
	add(13)
	thirteen := history(thread)
	if !strings.Contains(twelve[0].Content, "早期对话摘要") || twelve[1].Content != "问7" {
		t.Fatal("after 12 turns the first 6 are summarized", twelve[0].Content, twelve[1].Content)
	}
	for i := range twelve {
		if twelve[i].Content != thirteen[i].Content {
			t.Fatal("the prefix changed between consecutive turns", i)
		}
	}
}
