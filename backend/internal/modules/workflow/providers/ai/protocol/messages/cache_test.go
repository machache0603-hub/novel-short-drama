package messages

import (
	"encoding/json"
	"strings"
	"testing"

	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/pkg/chat"
)

func encodeFixture(t *testing.T, req chat.Request) map[string]any {
	t.Helper()
	_, body, err := Codec{}.Encode(&contract.Call{Endpoint: contract.Endpoint{Base: "https://api.anthropic.com/v1", Model: "claude-fixture"}, Request: req})
	if err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err = json.Unmarshal(body, &payload); err != nil {
		t.Fatal(err)
	}
	return payload
}

func multiTurn(key string) chat.Request {
	state, _ := json.Marshal(contract.State{Protocol: contract.ProtocolMessages, Model: "claude-fixture", Items: json.RawMessage(`[{"type":"thinking","thinking":"","signature":"SIG"},{"type":"text","text":"上一轮回答"}]`)})
	return chat.Request{System: "系统说明", CacheKey: key, Tools: []chat.Tool{{Name: "docs.search", Description: "查文档", Input: json.RawMessage(`{"type":"object"}`)}},
		Messages: []chat.Message{
			{Role: "user", Content: "上一轮提问"},
			{Role: "assistant", Content: "上一轮回答", State: state},
			{Role: "user", Content: "本轮提问"},
			{Role: "assistant", Calls: []chat.Call{{ID: "c1", Name: "docs.search", Arguments: json.RawMessage(`{"query":"x"}`)}}},
			{Role: "tool", CallID: "c1", Content: "检索结果"},
		}}
}

// 多轮对话：系统提示词、上一轮末尾与本次请求末尾带缓存断点（思考块不带）；断点不超过 4 个；原样回传的上一轮状态不被修改。
func TestMessagesCacheBreakpointsOnlyForMultiTurnRequests(t *testing.T) {
	req := multiTurn("agent-fixture")
	before, _ := json.Marshal(req.Messages)
	payload := encodeFixture(t, req)
	raw, _ := json.Marshal(payload)
	if n := strings.Count(string(raw), `"cache_control"`); n != 3 {
		t.Fatal("expected 3 cache breakpoints", n, string(raw))
	}
	system := payload["system"].([]any)[0].(map[string]any)
	if system["text"] != "系统说明" || system["cache_control"] == nil {
		t.Fatal("system breakpoint missing", system)
	}
	messages := payload["messages"].([]any)
	previous := messages[1].(map[string]any)["content"].([]any)
	if previous[0].(map[string]any)["cache_control"] != nil || previous[1].(map[string]any)["cache_control"] == nil {
		t.Fatal("previous turn breakpoint must skip thinking blocks", previous)
	}
	last := messages[len(messages)-1].(map[string]any)["content"].([]any)
	if last[len(last)-1].(map[string]any)["type"] != "tool_result" || last[len(last)-1].(map[string]any)["cache_control"] == nil {
		t.Fatal("request end breakpoint missing", last)
	}
	if after, _ := json.Marshal(req.Messages); string(after) != string(before) {
		t.Fatal("encoding modified the saved continuation state")
	}

	plain := encodeFixture(t, multiTurn(""))
	plainRaw, _ := json.Marshal(plain)
	if strings.Contains(string(plainRaw), "cache_control") || plain["system"] != "系统说明" {
		t.Fatal("one-shot requests must not write cache", string(plainRaw))
	}
	noSystem := multiTurn("agent-fixture")
	noSystem.System = ""
	tools := encodeFixture(t, noSystem)["tools"].([]any)
	if tools[len(tools)-1].(map[string]any)["cache_control"] == nil {
		t.Fatal("without a system prompt the tool list ends the fixed prefix")
	}
}
