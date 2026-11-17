package ai

import (
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

// 录制式夹具：按顺序返回预先写好的响应，并保存每次请求的路径、头和请求体。
type recorded struct {
	path   string
	header http.Header
	body   map[string]any
	raw    string
}

func fixtureServer(t *testing.T, replies ...string) (*httptest.Server, func() []recorded) {
	t.Helper()
	var mu sync.Mutex
	var seen []recorded
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		mu.Lock()
		index := len(seen)
		seen = append(seen, recorded{path: r.URL.Path, header: r.Header.Clone(), body: body, raw: string(raw)})
		mu.Unlock()
		if index >= len(replies) {
			http.Error(w, "unexpected request", 500)
			return
		}
		if strings.HasPrefix(replies[index], "data:") || strings.HasPrefix(replies[index], "event:") {
			w.Header().Set("Content-Type", "text/event-stream")
		} else {
			w.Header().Set("Content-Type", "application/json")
		}
		fmt.Fprint(w, replies[index])
	}))
	t.Cleanup(server.Close)
	return server, func() []recorded { mu.Lock(); defer mu.Unlock(); return append([]recorded(nil), seen...) }
}

func sse(events ...string) string {
	var b strings.Builder
	for _, e := range events {
		b.WriteString("data: " + e + "\n\n")
	}
	return b.String()
}

func mustProvider(t *testing.T, ep Endpoint) *EndpointProvider {
	t.Helper()
	p, err := NewDefaultRegistry().Provider(ep)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func tool() []chat.Tool {
	return []chat.Tool{{Name: "docs.search", Description: "检索", Input: json.RawMessage(`{"type":"object","properties":{"query":{"type":"string"}}}`)}}
}

func counts(t *testing.T, u meter.TokenUsage, in, out int) {
	t.Helper()
	a, b := u.Counts()
	if a == nil || b == nil || *a != in || *b != out {
		t.Fatalf("usage %v/%v want %d/%d", a, b, in, out)
	}
}

// Responses：流式工具调用 → 保存推理与函数调用输出项 → 下一轮原样回传并附 function_call_output；普通调用解析正文与用量。
func TestResponsesStreamToolRoundTripAndNormalCall(t *testing.T) {
	reasoning := `{"type":"reasoning","id":"rs_1","summary":[],"encrypted_content":"ENC-1"}`
	call := `{"type":"function_call","id":"fc_1","call_id":"call_1","name":"docs__search","arguments":"{\"query\":\"连线\"}"}`
	turn1 := sse(
		`{"type":"response.created","response":{"id":"r1"}}`,
		`{"type":"response.output_item.done","output_index":0,"item":`+reasoning+`}`,
		`{"type":"response.function_call_arguments.delta","output_index":1,"delta":"{\"query\""}`,
		`{"type":"response.output_item.done","output_index":1,"item":`+call+`}`,
		`{"type":"response.completed","response":{"status":"completed","output":[`+reasoning+`,`+call+`],"usage":{"input_tokens":40,"input_tokens_details":{"cached_tokens":30},"output_tokens":12,"output_tokens_details":{"reasoning_tokens":9},"total_tokens":52}}}`)
	turn2 := sse(
		`{"type":"response.output_text.delta","output_index":0,"delta":"按文档"}`,
		`{"type":"response.output_text.delta","output_index":0,"delta":"回答"}`,
		`{"type":"response.completed","response":{"status":"completed","output":[{"type":"message","id":"msg_1","role":"assistant","content":[{"type":"output_text","text":"按文档回答"}]}],"usage":{"input_tokens":60,"output_tokens":4,"total_tokens":64}}}`)
	normal := `{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}],"usage":{"input_tokens":5,"output_tokens":2,"total_tokens":7}}`
	server, seen := fixtureServer(t, turn1, turn2, normal)
	p := mustProvider(t, Endpoint{Base: server.URL + "/v1", Key: "k", Model: "gpt-6-astra", Settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolResponses, Effort: "high"}})
	model, err := ChatFromProvider(p, nil)
	if err != nil || !model.Capabilities().Tools {
		t.Fatal("responses should allow tools", err)
	}
	ctx := WithOutputTokenSettings(context.Background(), OutputTokenSettings{MaxTokens: 777, Parameter: "max_tokens"})
	req := chat.Request{System: "系统", Messages: []chat.Message{{Role: "user", Content: "怎么连线"}}, Tools: tool()}
	first, err := model.Stream(ctx, req, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Message.Calls) != 1 || first.Message.Calls[0].Name != "docs.search" || first.Message.Calls[0].ID != "call_1" || string(first.Message.Calls[0].Arguments) != `{"query":"连线"}` {
		t.Fatalf("%+v", first.Message)
	}
	counts(t, first.Usage, 40, 12) // 缓存命中与推理 Token 已包含在内，不重复相加
	if len(first.Message.State) == 0 || strings.Contains(first.Message.Content, "ENC-1") {
		t.Fatal("reasoning items must be kept as server state, not text")
	}
	req.Messages = append(req.Messages, first.Message, chat.Message{Role: "tool", CallID: "call_1", Content: `{"sections":[]}`})
	var text strings.Builder
	second, err := model.Stream(ctx, req, func(e chat.Event) {
		if e.Type == "text_delta" {
			text.WriteString(e.Text)
		}
	})
	if err != nil || second.Message.Content != "按文档回答" || text.String() != "按文档回答" {
		t.Fatal(second.Message.Content, text.String(), err)
	}
	out, tokens, err := p.Generate(context.Background(), "s", "x")
	if err != nil || out != "ok" || tokens != 7 {
		t.Fatal(out, tokens, err)
	}
	r := seen()
	if r[0].path != "/v1/responses" || r[0].header.Get("Authorization") != "Bearer k" {
		t.Fatal(r[0].path, r[0].header)
	}
	if r[0].body["store"] != false || !strings.Contains(r[0].raw, `"include":["reasoning.encrypted_content"]`) || r[0].body["instructions"] != "系统" || r[0].body["max_output_tokens"] != float64(777) {
		t.Fatal(r[0].raw)
	}
	if !strings.Contains(r[0].raw, `"reasoning":{"effort":"high"}`) || !strings.Contains(r[0].raw, `"name":"docs__search"`) || strings.Contains(r[0].raw, `"function":{`) {
		t.Fatal("responses tool/effort shape", r[0].raw)
	}
	input := r[1].raw
	if !strings.Contains(input, `"encrypted_content":"ENC-1"`) || !strings.Contains(input, `"call_id":"call_1","name":"docs__search"`) || !strings.Contains(input, `{"call_id":"call_1","output":"{\"sections\":[]}","type":"function_call_output"}`) {
		t.Fatal("second turn must replay reasoning and function_call items", input)
	}
	if strings.Index(input, "ENC-1") > strings.Index(input, "function_call_output") {
		t.Fatal("replayed items must precede the tool output")
	}
	if _, has := r[2].body["max_output_tokens"]; has || r[2].body["stream"] != nil {
		t.Fatal("normal call without billing snapshot must not add an output limit", r[2].raw)
	}
}

// Messages：思考块与签名原样保存并在工具续轮中回传；缓存输入计入输入用量；型号切换后不回传其他型号的思考块。
func TestMessagesThinkingSignaturesSurviveToolContinuation(t *testing.T) {
	turn1 := sse(
		`{"type":"message_start","message":{"usage":{"input_tokens":100,"cache_creation_input_tokens":10,"cache_read_input_tokens":50,"output_tokens":1}}}`,
		`{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":""}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"先查文档"}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"SIG-1"}}`,
		`{"type":"content_block_stop","index":0}`,
		`{"type":"content_block_start","index":1,"content_block":{"type":"redacted_thinking","data":"REDACTED"}}`,
		`{"type":"content_block_stop","index":1}`,
		`{"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_1","name":"docs__search","input":{}}}`,
		`{"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\"query\":"}}`,
		`{"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"\"连线\"}"}}`,
		`{"type":"content_block_stop","index":2}`,
		`{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":30}}`,
		`{"type":"message_stop"}`)
	turn2 := sse(
		`{"type":"message_start","message":{"usage":{"input_tokens":200,"output_tokens":1}}}`,
		`{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`,
		`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"完成"}}`,
		`{"type":"content_block_stop","index":0}`,
		`{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}`,
		`{"type":"message_stop"}`)
	server, seen := fixtureServer(t, turn1, turn2, turn2)
	settings := Settings{Family: FamilyAnthropic, Protocol: ProtocolMessages, Effort: "medium"}
	p := mustProvider(t, Endpoint{Base: server.URL + "/v1", Key: "k", Model: "claude-opus-5-5", Settings: settings})
	model, _ := ChatFromProvider(p, nil)
	req := chat.Request{System: "系统", Messages: []chat.Message{{Role: "user", Content: "怎么连线"}}, Tools: tool()}
	first, err := model.Stream(context.Background(), req, nil)
	if err != nil {
		t.Fatal(err)
	}
	counts(t, first.Usage, 160, 30)
	if len(first.Message.Calls) != 1 || string(first.Message.Calls[0].Arguments) != `{"query":"连线"}` || first.Message.Content != "" || strings.Contains(first.Message.Content, "先查文档") {
		t.Fatalf("%+v", first.Message)
	}
	req.Messages = append(req.Messages, first.Message, chat.Message{Role: "tool", CallID: "toolu_1", Content: "结果"})
	if _, err = model.Stream(context.Background(), req, nil); err != nil {
		t.Fatal(err)
	}
	// 同一历史换成另一型号：不能回传上一型号的思考块，按正文与工具调用重建。
	other, _ := ChatFromProvider(mustProvider(t, Endpoint{Base: server.URL, Key: "k", Model: "claude-sonnet-5-5", Settings: Settings{Family: FamilyAnthropic, Protocol: ProtocolMessages, Gateway: GatewaySub2API}}), nil)
	if _, err = other.Stream(context.Background(), req, nil); err != nil {
		t.Fatal(err)
	}
	r := seen()
	if r[0].path != "/v1/messages" || r[0].header.Get("x-api-key") != "k" || r[0].header.Get("anthropic-version") == "" || r[0].header.Get("Authorization") != "" {
		t.Fatal("standard messages auth", r[0].path, r[0].header)
	}
	if !strings.Contains(r[0].raw, `"output_config":{"effort":"medium"}`) || strings.Contains(r[0].raw, `"thinking":`) {
		t.Fatal("effort only; adaptive thinking is the default on this model", r[0].raw)
	}
	replay := r[1].raw
	if !strings.Contains(replay, `"signature":"SIG-1"`) || !strings.Contains(replay, `"thinking":"先查文档"`) || !strings.Contains(replay, `"data":"REDACTED"`) {
		t.Fatal("thinking blocks must be passed back unchanged", replay)
	}
	if strings.Index(replay, "SIG-1") > strings.Index(replay, "toolu_1") || !strings.Contains(replay, `"tool_result","tool_use_id":"toolu_1"`) && !strings.Contains(replay, `"tool_use_id":"toolu_1"`) {
		t.Fatal("block order or tool_result", replay)
	}
	if strings.Contains(r[2].raw, "SIG-1") || !strings.Contains(r[2].raw, `"type":"tool_use"`) {
		t.Fatal("switching model must drop foreign thinking blocks", r[2].raw)
	}
	if r[2].header.Get("Authorization") != "Bearer k" || r[2].header.Get("x-api-key") != "" {
		t.Fatal("sub2api preset uses bearer auth", r[2].header)
	}
}

// DeepSeek：流式 reasoning_content 不进入正文，作为状态保存；带工具的下一轮原样回传；
// 用量不把缓存命中或推理 Token 重复相加。通用系列不发送 reasoning_content。
func TestDeepSeekReasoningContentReplay(t *testing.T) {
	turn1 := sse(
		`{"choices":[{"index":0,"delta":{"reasoning_content":"需要检索"}}],"usage":null}`,
		`{"choices":[{"index":0,"delta":{"content":"","tool_calls":[{"index":0,"id":"call_ds","function":{"name":"docs__search","arguments":"{\"query\":\"x\"}"}}]}}],"usage":null}`,
		`{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":20,"completion_tokens":9,"prompt_cache_hit_tokens":5,"prompt_cache_miss_tokens":15,"completion_tokens_details":{"reasoning_tokens":4},"total_tokens":29}}`,
		`[DONE]`)
	done := sse(`{"choices":[{"index":0,"delta":{"content":"好"},"finish_reason":"stop"}],"usage":{"prompt_tokens":30,"completion_tokens":2,"total_tokens":32}}`, `[DONE]`)
	server, seen := fixtureServer(t, turn1, done, done)
	ds := mustProvider(t, Endpoint{Base: server.URL, Key: "k", Model: "deepseek-v4-pro", Settings: Settings{Family: FamilyDeepSeek, Protocol: ProtocolChatCompletions, Thinking: "enabled", Effort: "high"}})
	model, _ := ChatFromProvider(ds, nil)
	if model.Capabilities().Vision {
		t.Fatal("deepseek does not accept images by default")
	}
	req := chat.Request{Messages: []chat.Message{{Role: "user", Content: "问"}}, Tools: tool()}
	first, err := model.Stream(context.Background(), req, nil)
	if err != nil {
		t.Fatal(err)
	}
	counts(t, first.Usage, 20, 9)
	if first.Message.Content != "" || len(first.Message.Calls) != 1 {
		t.Fatalf("%+v", first.Message)
	}
	req.Messages = append(req.Messages, first.Message, chat.Message{Role: "tool", CallID: "call_ds", Content: "r"})
	if _, err = model.Stream(context.Background(), req, nil); err != nil {
		t.Fatal(err)
	}
	generic, _ := ChatFromProvider(mustProvider(t, Endpoint{Base: server.URL, Key: "k", Model: "deepseek-v4-pro", Settings: Settings{Protocol: ProtocolChatCompletions}}), nil)
	if _, err = generic.Stream(context.Background(), req, nil); err != nil {
		t.Fatal(err)
	}
	r := seen()
	if !strings.Contains(r[0].raw, `"thinking":{"type":"enabled"}`) || !strings.Contains(r[0].raw, `"reasoning_effort":"high"`) || !strings.Contains(r[0].raw, `"include_usage":true`) {
		t.Fatal(r[0].raw)
	}
	if !strings.Contains(r[1].raw, `"reasoning_content":"需要检索"`) || !strings.Contains(r[1].raw, `"tool_call_id":"call_ds"`) {
		t.Fatal("reasoning_content must be passed back with tools", r[1].raw)
	}
	if strings.Contains(r[2].raw, "reasoning_content") {
		t.Fatal("generic family must not send deepseek-only fields", r[2].raw)
	}
}

// 协议只看配置：Claude 型号经中转 Chat Completions 提供时用 Chat 编解码；
// 未配置协议的旧端点仅保留原有规则（Anthropic 官方地址走 Messages）。
func TestProtocolComesFromConfigurationNotNames(t *testing.T) {
	reply := `{"choices":[{"message":{"content":"ok"}}],"usage":{"prompt_tokens":1,"completion_tokens":1}}`
	server, seen := fixtureServer(t, reply)
	relay := mustProvider(t, Endpoint{Base: server.URL + "/v1", Key: "k", Model: "claude-opus-5-5", Settings: Settings{Family: FamilyAnthropic, Protocol: ProtocolChatCompletions, Gateway: GatewayNewAPI, Effort: "high", Thinking: "disabled"}})
	if out, _, err := relay.Generate(context.Background(), "s", "x"); err != nil || out != "ok" {
		t.Fatal(out, err)
	}
	r := seen()[0]
	if r.path != "/v1/chat/completions" || r.header.Get("Authorization") != "Bearer k" || strings.Contains(r.raw, `"thinking"`) || strings.Contains(r.raw, "output_config") {
		t.Fatal("relay chat completions", r.path, r.raw)
	}
	for _, tc := range []struct {
		ep   Endpoint
		want Protocol
	}{
		{Endpoint{Base: "https://relay.example.com/v1", Model: "claude-opus-5-5"}, ProtocolChatCompletions},
		{Endpoint{Base: "https://api.anthropic.com", Model: "anything"}, ProtocolMessages},
		{Endpoint{Base: "https://api.anthropic.com", Model: "x", Settings: Settings{Protocol: ProtocolChatCompletions}}, ProtocolChatCompletions},
		{Endpoint{Base: "https://relay.example.com/v1", Model: "gpt-6-astra", Settings: Settings{Protocol: ProtocolResponses}}, ProtocolResponses},
	} {
		if p := mustProvider(t, tc.ep); p.Protocol() != tc.want {
			t.Fatal(tc.ep, p.Protocol())
		}
	}
	if _, err := NewDefaultRegistry().Provider(Endpoint{Base: "https://x.example.com", Model: "m", Settings: Settings{Protocol: "graphql"}}); err == nil {
		t.Fatal("unknown protocol accepted")
	}
}

// 型号参数在发出请求前校验：不支持的思考强度或模式、Chat 下不能调用工具的型号直接拒绝，不访问上游。
func TestFamilyParameterValidationBeforeDispatch(t *testing.T) {
	server, seen := fixtureServer(t)
	for _, tc := range []struct {
		name  string
		ep    Endpoint
		tools bool
	}{
		{"astra none", Endpoint{Model: "gpt-6-astra", Settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolResponses, Effort: "none"}}, false},
		{"astra chat tools", Endpoint{Model: "gpt-6-astra", Settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolChatCompletions}}, true},
		{"luna chat tools with reasoning", Endpoint{Model: "gpt-6-luna", Settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolChatCompletions, Effort: "low"}}, true},
		{"opus 5.5 disabled", Endpoint{Model: "claude-opus-5-5", Settings: Settings{Family: FamilyAnthropic, Protocol: ProtocolMessages, Thinking: "disabled"}}, false},
		{"sonnet 5.5 between_tools at max", Endpoint{Model: "claude-sonnet-5-5", Settings: Settings{Family: FamilyAnthropic, Protocol: ProtocolMessages, Thinking: "between_tools", Effort: "max"}}, false},
		{"sonnet 4.5 adaptive", Endpoint{Model: "claude-sonnet-4-5-20250929", Settings: Settings{Family: FamilyAnthropic, Protocol: ProtocolMessages, Thinking: "adaptive"}}, false},
		{"deepseek responses", Endpoint{Model: "deepseek-flash", Settings: Settings{Family: FamilyDeepSeek, Protocol: ProtocolResponses}}, false},
		{"openai messages", Endpoint{Model: "gpt-6-luna", Settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolMessages}}, false},
	} {
		tc.ep.Base, tc.ep.Key = server.URL, "k"
		p := mustProvider(t, tc.ep)
		req := chat.Request{Messages: []chat.Message{{Role: "user", Content: "x"}}}
		if tc.tools {
			req.Tools = tool()
		}
		if _, err := p.invoke(context.Background(), req, nil, true, nil); err == nil {
			t.Fatal(tc.name, "accepted")
		}
	}
	if len(seen()) != 0 {
		t.Fatal("invalid parameters reached the upstream")
	}
	astra := mustProvider(t, Endpoint{Base: server.URL, Model: "gpt-6-astra", Settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolChatCompletions}})
	sol := mustProvider(t, Endpoint{Base: server.URL, Model: "gpt-6-sol", Settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolChatCompletions, Effort: "none"}})
	off := false
	plain := mustProvider(t, Endpoint{Base: server.URL, Model: "gpt-6.1-terra", Settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolResponses, Tools: &off}})
	if astra.Capabilities().Tools || !sol.Capabilities().Tools || plain.Capabilities().Tools {
		t.Fatal("tool capability by model and protocol")
	}
	if !contractMatch("claude-opus-4-5-20251101", "claude-opus-4-5") || contractMatch("claude-opus-5-5", "claude-opus-5") {
		t.Fatal("snapshot matching")
	}
}

func contractMatch(model, known string) bool { return contract.MatchModel(model, known) }

// 官方支持的 max 强度应原样发送，不能被系列参数表提前拒绝。
func TestOpenAIKnownModelsAcceptMaxEffort(t *testing.T) {
	for _, model := range []string{"gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna"} {
		t.Run(model, func(t *testing.T) {
			server, seen := fixtureServer(t, `{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}],"usage":{"input_tokens":1,"output_tokens":1}}`)
			p := mustProvider(t, Endpoint{Base: server.URL + "/v1", Model: model, Settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolResponses, Effort: "max"}})
			if _, _, err := p.Generate(context.Background(), "system", "input"); err != nil {
				t.Fatal(err)
			}
			reasoning, _ := seen()[0].body["reasoning"].(map[string]any)
			if reasoning["effort"] != "max" {
				t.Fatal("max effort missing from request", reasoning)
			}
		})
	}
}
