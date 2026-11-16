package ai

import (
	"backend/internal/pkg/chat"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestChatProtocolsStreamAndTools(t *testing.T) {
	for _, native := range []bool{false, true} {
		t.Run(fmt.Sprint(native), func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var req map[string]json.RawMessage
				if json.NewDecoder(r.Body).Decode(&req) != nil {
					t.Error("request")
				}
				if string(req["stream"]) != "true" || !strings.Contains(string(req["tools"]), "docs__search") {
					t.Error("missing tools")
				}
				if native {
					fmt.Fprint(w, "data: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":12,\"output_tokens\":0}}}\n\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"查阅\"}}\n\ndata: {\"type\":\"content_block_start\",\"index\":1,\"content_block\":{\"type\":\"tool_use\",\"id\":\"call-1\",\"name\":\"docs__search\",\"input\":{}}}\n\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"{\\\"query\\\":\"}}\n\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"input_json_delta\",\"partial_json\":\"\\\"连线\\\"}\"}}\n\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":5}}\n\ndata: {\"type\":\"message_stop\"}\n\n")
				} else {
					for _, v := range []string{`{"choices":[{"delta":{"content":"查阅","tool_calls":[{"index":0,"id":"call-1","function":{"name":"docs__search","arguments":"{\"query\":"}}]}}]}`, `{"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"连线\"}"}}]}}]}`, `{"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":5,"total_tokens":17}}`, `[DONE]`} {
						fmt.Fprintf(w, "data: %s\n\n", v)
					}
				}
			}))
			defer server.Close()
			var provider Provider = NewOpenAIProvider(server.URL, "fixture", "model")
			if native {
				p := NewAnthropicProvider(server.URL, "fixture", "model")
				provider = p
			}
			model, err := ChatFromProvider(provider, nil)
			if err != nil {
				t.Fatal(err)
			}
			events := []chat.Event{}
			result, err := model.Stream(context.Background(), chat.Request{System: "测试", Messages: []chat.Message{{Role: "user", Content: "怎么连线"}}, Tools: []chat.Tool{{Name: "docs.search", Input: json.RawMessage(`{"type":"object"}`)}}}, func(e chat.Event) { events = append(events, e) })
			if err != nil {
				t.Fatal(err)
			}
			a, b := result.Usage.Counts()
			if a == nil || b == nil || *a != 12 || *b != 5 || result.Message.Content != "查阅" || len(result.Message.Calls) != 1 {
				t.Fatalf("%+v", result)
			}
			c := result.Message.Calls[0]
			if c.Name != "docs.search" || string(c.Arguments) != `{"query":"连线"}` || c.ID != "call-1" || len(events) != 4 {
				t.Fatalf("%+v %+v", c, events)
			}
		})
	}
}
func TestChatMissingTerminalAndErrorDoNotSucceed(t *testing.T) {
	for _, body := range []string{`data: {"choices":[{"delta":{"content":"partial"}}]}` + "\n\n", `data: {"type":"error","error":{"message":"secret"}}` + "\n\n"} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, body) }))
		model, _ := ChatFromProvider(NewOpenAIProvider(server.URL, "fixture", "model"), nil)
		if _, err := model.Stream(context.Background(), chat.Request{}, nil); err == nil {
			t.Fatal("truncated/error stream succeeded")
		}
		server.Close()
	}
}
func TestChatWireRoundTripAndOutputSettings(t *testing.T) {
	req := chat.Request{MaxOutput: 123, System: "s", Messages: []chat.Message{{Role: "assistant", Calls: []chat.Call{{ID: "a", Name: "canvas.summary", Arguments: json.RawMessage(`{}`)}}}, {Role: "tool", CallID: "a", Content: "data"}}}
	for _, native := range []bool{false, true} {
		raw, err := WireRequest(WithOutputTokenSettings(context.Background(), OutputTokenSettings{MaxTokens: 123, Parameter: "max_completion_tokens"}), req, "m", native)
		if err != nil || !strings.Contains(string(raw), "canvas__summary") {
			t.Fatal(string(raw), err)
		}
		if native && !strings.Contains(string(raw), "tool_result") || !native && !strings.Contains(string(raw), "max_completion_tokens") {
			t.Fatal(string(raw))
		}
	}
}
