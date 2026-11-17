package ai

import (
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 录制响应：testdata/recorded/ 下的夹具按各家官方文档的响应格式手工整理（含中转站常见变体），
// 不是真实付费调用的抓包。每个用例检查正文、用量（缺失时必须是“未知”而不是 0）、写入计量回执的协议与缓存明细、
// 续轮状态，以及异常结束必须报错且不产生成功回执。
func recordedBody(t *testing.T, name string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("testdata", "recorded", name))
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func intPtr(v int) *int { return &v }

func TestRecordedProtocolFixtures(t *testing.T) {
	chatSettings := Settings{Family: FamilyGeneric, Protocol: ProtocolChatCompletions}
	respSettings := Settings{Family: FamilyOpenAI, Protocol: ProtocolResponses}
	msgSettings := Settings{Family: FamilyAnthropic, Protocol: ProtocolMessages}
	relayMessages := Settings{Family: FamilyAnthropic, Protocol: ProtocolMessages, Gateway: GatewaySub2API}
	cases := []struct {
		name, file    string
		settings      Settings
		stream        bool
		wantErr       bool
		text          string
		in, out       int // -1 表示上游没有给出（未知）
		create, read  *int
		state, path   string
		bearer        bool
		protocol      contract.Protocol
		skipModelName bool
	}{
		{name: "chat 官方普通", file: "chat_official.json", settings: chatSettings, text: "你好", in: 100, out: 40, path: "/v1/chat/completions", protocol: ProtocolChatCompletions},
		{name: "chat 官方流式", file: "chat_official_stream.sse", settings: chatSettings, stream: true, text: "你好", in: 100, out: 40, path: "/v1/chat/completions", protocol: ProtocolChatCompletions},
		{name: "chat 中转流式（用量在结束块、无 DONE、带缓存字段）", file: "chat_relay_stream.sse", settings: chatSettings, stream: true, text: "好", in: 30, out: 5, create: intPtr(4), read: intPtr(20), path: "/v1/chat/completions", protocol: ProtocolChatCompletions},
		{name: "chat 用量缺失", file: "chat_usage_missing.sse", settings: chatSettings, stream: true, text: "好", in: -1, out: -1, path: "/v1/chat/completions", protocol: ProtocolChatCompletions},
		{name: "chat 中途截断", file: "chat_truncated.sse", settings: chatSettings, stream: true, wantErr: true},
		{name: "responses 官方普通（推理项保存为续轮状态）", file: "responses_official.json", settings: respSettings, text: "你好", in: 120, out: 30, state: "enc-official", path: "/v1/responses", protocol: ProtocolResponses},
		{name: "responses 官方流式（含 event 行）", file: "responses_official_stream.sse", settings: respSettings, stream: true, text: "你好", in: 10, out: 2, path: "/v1/responses", protocol: ProtocolResponses},
		{name: "responses 中转流式（仅 data 行、带 DONE）", file: "responses_relay_stream.sse", settings: Settings{Family: FamilyOpenAI, Protocol: ProtocolResponses, Gateway: GatewayNewAPI}, stream: true, text: "你好", in: 10, out: 2, path: "/v1/responses", protocol: ProtocolResponses},
		{name: "responses 达到输出上限（incomplete 按实际用量）", file: "responses_incomplete.sse", settings: respSettings, stream: true, text: "你", in: 10, out: 16, path: "/v1/responses", protocol: ProtocolResponses},
		{name: "responses 用量缺失", file: "responses_usage_missing.sse", settings: respSettings, stream: true, text: "你好", in: -1, out: -1, path: "/v1/responses", protocol: ProtocolResponses},
		{name: "responses 上游失败事件", file: "responses_failed.sse", settings: respSettings, stream: true, wantErr: true},
		{name: "responses 未收到完成事件", file: "responses_truncated.sse", settings: respSettings, stream: true, wantErr: true},
		{name: "messages 官方普通（缓存输入计入、签名保存）", file: "messages_official.json", settings: msgSettings, text: "你好", in: 510, out: 40, create: intPtr(200), read: intPtr(300), state: "sig-official", path: "/v1/messages", protocol: ProtocolMessages},
		{name: "messages 官方流式（event 行、ping、思考签名）", file: "messages_official_stream.sse", settings: msgSettings, stream: true, text: "你好", in: 100, out: 25, create: intPtr(0), read: intPtr(88), state: "sig-stream", path: "/v1/messages", protocol: ProtocolMessages},
		{name: "messages 中转流式（Bearer、省略 block_stop、用量在 delta）", file: "messages_relay_stream.sse", settings: relayMessages, stream: true, text: "你好", in: 100, out: 25, create: intPtr(0), read: intPtr(88), state: "sig-stream", path: "/v1/messages", bearer: true, protocol: ProtocolMessages},
		{name: "messages 用量缺失", file: "messages_usage_missing.sse", settings: msgSettings, stream: true, text: "你好", in: -1, out: -1, path: "/v1/messages", protocol: ProtocolMessages},
		{name: "messages 流中错误事件", file: "messages_error_event.sse", settings: msgSettings, stream: true, wantErr: true},
		{name: "messages 未收到 message_stop", file: "messages_truncated.sse", settings: msgSettings, stream: true, wantErr: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			server, seen := fixtureServer(t, recordedBody(t, c.file))
			p := mustProvider(t, Endpoint{Base: server.URL + "/v1", Key: "fixture-secret", Model: "model-x", Settings: c.settings})
			reports := []meter.Usage{}
			ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { reports = append(reports, u); return nil })
			result, err := p.invoke(ctx, chat.Request{System: "测试", Messages: []chat.Message{{Role: "user", Content: "问"}}}, nil, c.stream, nil)
			if c.wantErr {
				if err == nil || len(reports) != 0 {
					t.Fatalf("异常结束必须报错且不产生成功回执：err=%v reports=%d", err, len(reports))
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if result.Message.Content != c.text {
				t.Fatalf("text %q want %q", result.Message.Content, c.text)
			}
			if len(reports) != 1 {
				t.Fatalf("reports %d", len(reports))
			}
			r := reports[0]
			in, out := result.Usage.Counts()
			if c.in < 0 {
				if in != nil || out != nil || r.InputTokens != nil || r.OutputTokens != nil {
					t.Fatalf("缺失用量必须保持未知，不能按 0 结算：%v %v", in, out)
				}
			} else if in == nil || out == nil || *in != c.in || *out != c.out || *r.InputTokens != c.in || *r.OutputTokens != c.out {
				t.Fatalf("usage %v/%v want %d/%d", in, out, c.in, c.out)
			}
			if r.Protocol != string(c.protocol) {
				t.Fatalf("receipt protocol %q", r.Protocol)
			}
			for _, pair := range [][2]*int{{r.CacheCreationTokens, c.create}, {r.CacheReadTokens, c.read}} {
				if (pair[0] == nil) != (pair[1] == nil) || pair[0] != nil && *pair[0] != *pair[1] {
					t.Fatalf("cache receipt %v/%v want %v/%v", r.CacheCreationTokens, r.CacheReadTokens, c.create, c.read)
				}
			}
			if c.state != "" && !strings.Contains(string(result.Message.State), c.state) {
				t.Fatalf("state %s", result.Message.State)
			}
			req := seen()[0]
			if req.path != c.path {
				t.Fatalf("path %s want %s", req.path, c.path)
			}
			if c.protocol == ProtocolMessages {
				if c.bearer != (req.header.Get("Authorization") == "Bearer fixture-secret") || c.bearer == (req.header.Get("x-api-key") == "fixture-secret") {
					t.Fatalf("auth header %v", req.header)
				}
			} else if req.header.Get("Authorization") != "Bearer fixture-secret" {
				t.Fatalf("auth header %v", req.header)
			}
		})
	}
}

// Chat Completions 多轮工具：流式分片的工具参数合并 → 第二轮把助手的 tool_calls 与 tool 结果按原编号回传。
func TestRecordedChatToolRoundTrip(t *testing.T) {
	server, seen := fixtureServer(t, recordedBody(t, "chat_tool_stream.sse"), recordedBody(t, "chat_tool_answer.json"))
	p := mustProvider(t, Endpoint{Base: server.URL + "/v1", Key: "k", Model: "model-x", Settings: Settings{Family: FamilyGeneric, Protocol: ProtocolChatCompletions}})
	history := []chat.Message{{Role: "user", Content: "怎么连线"}}
	first, err := p.invoke(context.Background(), chat.Request{Messages: history, Tools: tool()}, nil, true, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Message.Calls) != 1 || first.Message.Calls[0].Name != "docs.search" || first.Message.Calls[0].ID != "call_a" || string(first.Message.Calls[0].Arguments) != `{"query":"连线"}` {
		t.Fatalf("calls %+v", first.Message.Calls)
	}
	counts(t, first.Usage, 50, 12)
	history = append(history, first.Message, chat.Message{Role: "tool", CallID: "call_a", Content: `{"sections":["连线"]}`})
	second, err := p.invoke(context.Background(), chat.Request{Messages: history, Tools: tool()}, nil, false, nil)
	if err != nil || second.Message.Content != "按文档拖动端口即可连线。" {
		t.Fatal(err, second.Message.Content)
	}
	var sent struct {
		Messages []struct {
			Role       string `json:"role"`
			ToolCallID string `json:"tool_call_id"`
			ToolCalls  []struct {
				ID       string `json:"id"`
				Function struct{ Name, Arguments string }
			} `json:"tool_calls"`
		} `json:"messages"`
	}
	if err = json.Unmarshal([]byte(seen()[1].raw), &sent); err != nil {
		t.Fatal(err)
	}
	var assistant, toolMsg bool
	for _, m := range sent.Messages {
		if m.Role == "assistant" && len(m.ToolCalls) == 1 && m.ToolCalls[0].ID == "call_a" && m.ToolCalls[0].Function.Name == "docs__search" && m.ToolCalls[0].Function.Arguments == `{"query":"连线"}` {
			assistant = true
		}
		if m.Role == "tool" && m.ToolCallID == "call_a" {
			toolMsg = true
		}
	}
	if !assistant || !toolMsg {
		t.Fatalf("second turn %s", seen()[1].raw)
	}
}
