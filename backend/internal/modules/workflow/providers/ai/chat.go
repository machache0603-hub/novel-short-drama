package ai

import (
	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
)

// ChatModel 与原有 Provider 并存，复用其客户端、协议和安全边界。
type ChatModel = chat.Model
type ChatCapabilities = chat.Capabilities
type ChatRequest = chat.Request
type ChatEvent = chat.Event
type ChatResult = chat.Result
type streamModel struct {
	name, base, key string
	anthropic       bool
	client          *http.Client
	capabilities    chat.Capabilities
}

func ChatFromProvider(provider Provider, tools *bool) (ChatModel, error) {
	p := &streamModel{capabilities: chat.Capabilities{Tools: true, Vision: true}}
	switch v := provider.(type) {
	case *OpenAIProvider:
		p.name, p.base, p.key, p.client = v.model, v.base, v.key, v.client
	case *AnthropicProvider:
		p.name, p.base, p.key, p.client, p.anthropic = v.model, v.base, v.key, v.client, true
	default:
		return nil, fmt.Errorf("此模型不支持对话通道")
	}
	if tools != nil {
		p.capabilities.Tools = *tools
	}
	return p, nil
}
func (p *streamModel) Name() string                    { return p.name }
func (p *streamModel) Capabilities() chat.Capabilities { return p.capabilities }

// WireRequest 同时供计费报价使用，预算包含实际序列化的消息和工具定义。
func WireRequest(ctx context.Context, req chat.Request, model string, anthropic bool) ([]byte, error) {
	payload := map[string]any{"model": model, "stream": true}
	messages := []any{}
	if !anthropic && req.System != "" {
		messages = append(messages, map[string]any{"role": "system", "content": req.System})
	}
	for _, m := range req.Messages {
		if !anthropic {
			item := map[string]any{"role": m.Role, "content": m.Content}
			if m.CallID != "" {
				item["tool_call_id"] = m.CallID
			}
			if len(m.Calls) > 0 {
				calls := []any{}
				for _, c := range m.Calls {
					calls = append(calls, map[string]any{"id": c.ID, "type": "function", "function": map[string]any{"name": wireToolName(c.Name), "arguments": string(c.Arguments)}})
				}
				item["tool_calls"] = calls
			}
			messages = append(messages, item)
		} else {
			role := m.Role
			blocks := []any{}
			if role == "tool" {
				role = "user"
				blocks = append(blocks, map[string]any{"type": "tool_result", "tool_use_id": m.CallID, "content": m.Content})
			} else {
				if m.Content != "" {
					blocks = append(blocks, map[string]any{"type": "text", "text": m.Content})
				}
				for _, c := range m.Calls {
					blocks = append(blocks, map[string]any{"type": "tool_use", "id": c.ID, "name": wireToolName(c.Name), "input": c.Arguments})
				}
			}
			messages = append(messages, map[string]any{"role": role, "content": blocks})
		}
	}
	payload["messages"] = messages
	limit := req.MaxOutput
	if limit <= 0 {
		limit = MaxOutputTokens(ctx, "")
	}
	if anthropic {
		payload["system"] = req.System
		payload["max_tokens"] = limit
	} else {
		a, b := openAIOutputTokens(ctx)
		if b > 0 {
			payload["max_completion_tokens"] = limit
		} else {
			_ = a
			payload["max_tokens"] = limit
		}
		payload["stream_options"] = map[string]bool{"include_usage": true}
	}
	if len(req.Tools) > 0 {
		items := []any{}
		for _, t := range req.Tools {
			if anthropic {
				items = append(items, map[string]any{"name": wireToolName(t.Name), "description": t.Description, "input_schema": t.Input})
			} else {
				items = append(items, map[string]any{"type": "function", "function": map[string]any{"name": wireToolName(t.Name), "description": t.Description, "parameters": t.Input}})
			}
		}
		payload["tools"] = items
	}
	return json.Marshal(payload)
}

// 两种上游函数名均不允许点号；站内名称在边界往返转换。
func wireToolName(name string) string  { return strings.ReplaceAll(name, ".", "__") }
func localToolName(name string) string { return strings.ReplaceAll(name, "__", ".") }

func (p *streamModel) Stream(ctx context.Context, in chat.Request, emit func(chat.Event)) (out chat.Result, err error) {
	out.Message.Role = "assistant"
	if !p.capabilities.Tools {
		in.Tools = nil
	}
	raw, err := WireRequest(ctx, in, p.name, p.anthropic)
	if err != nil {
		return out, err
	}
	endpoint := p.base + "/chat/completions"
	if p.anthropic {
		endpoint = p.base + "/v1/messages"
	}
	req, err := http.NewRequestWithContext(ctx, "POST", endpoint, bytes.NewReader(raw))
	if err != nil {
		return out, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	if p.anthropic {
		req.Header.Set("x-api-key", p.key)
		req.Header.Set("anthropic-version", "2023-06-01")
	} else {
		req.Header.Set("Authorization", "Bearer "+p.key)
	}
	resp, err := p.client.Do(req)
	if err != nil {
		return out, fmt.Errorf("chat transport: %w", err)
	}
	defer resp.Body.Close()
	if err = textHTTPStatus(ctx, resp.StatusCode); err != nil {
		return out, err
	}
	calls := map[int]*chat.Call{}
	arguments := map[int]string{}
	done := false
	scanner := bufio.NewScanner(io.LimitReader(resp.Body, 8<<20))
	scanner.Buffer(make([]byte, 4096), 256<<10)
	var data []string
	consume := func() error {
		if len(data) == 0 {
			return nil
		}
		raw := strings.Join(data, "\n")
		data = nil
		if raw == "[DONE]" {
			done = true
			return nil
		}
		var event struct {
			Type    string           `json:"type"`
			Index   int              `json:"index"`
			Error   json.RawMessage  `json:"error"`
			Usage   meter.TokenUsage `json:"usage"`
			Message struct {
				Usage meter.TokenUsage `json:"usage"`
			} `json:"message"`
			Block struct {
				Type, ID, Name string
				Text           string
				Input          json.RawMessage
			} `json:"content_block"`
			Delta struct {
				Type, Text string
				Partial    string `json:"partial_json"`
			} `json:"delta"`
			Choices []struct {
				Index  int     `json:"index"`
				Finish *string `json:"finish_reason"`
				Delta  struct {
					Content string `json:"content"`
					Calls   []struct {
						Index    int                              `json:"index"`
						ID       string                           `json:"id"`
						Function struct{ Name, Arguments string } `json:"function"`
					} `json:"tool_calls"`
				} `json:"delta"`
			} `json:"choices"`
		}
		if err := json.Unmarshal([]byte(raw), &event); err != nil {
			return fmt.Errorf("parse chat event: %w", err)
		}
		if event.Type == "error" || len(event.Error) > 0 && string(event.Error) != "null" {
			return fmt.Errorf("chat upstream stream error")
		}
		delta := ""
		if p.anthropic {
			switch event.Type {
			case "message_start":
				out.Usage = event.Message.Usage
			case "message_delta":
				if event.Usage.Output != nil {
					out.Usage.Output = event.Usage.Output
				}
			case "message_stop":
				done = true
			case "content_block_start":
				if event.Block.Type == "tool_use" {
					calls[event.Index] = &chat.Call{ID: event.Block.ID, Name: localToolName(event.Block.Name), Arguments: event.Block.Input}
				} else if event.Block.Type == "text" {
					delta = event.Block.Text
				}
			case "content_block_delta":
				if event.Delta.Type == "text_delta" {
					delta = event.Delta.Text
				}
				if event.Delta.Type == "input_json_delta" {
					arguments[event.Index] += event.Delta.Partial
				}
			}
		} else {
			if a, b := event.Usage.Counts(); a != nil || b != nil {
				out.Usage = event.Usage
			}
			for _, choice := range event.Choices {
				if choice.Index != 0 {
					continue
				}
				delta += choice.Delta.Content
				for _, v := range choice.Delta.Calls {
					if calls[v.Index] == nil {
						calls[v.Index] = &chat.Call{}
					}
					c := calls[v.Index]
					c.ID += v.ID
					c.Name += v.Function.Name
					arguments[v.Index] += v.Function.Arguments
				}
			}
		}
		if len(out.Message.Content)+len(delta) > 256<<10 {
			return fmt.Errorf("chat text too large")
		}
		out.Message.Content += delta
		if delta != "" && emit != nil {
			emit(chat.Event{Type: "text_delta", Text: delta})
		}
		if len(calls) > 12 {
			return fmt.Errorf("too many model tool calls")
		}
		for _, v := range arguments {
			if len(v) > 64<<10 {
				return fmt.Errorf("tool arguments too large")
			}
		}
		return nil
	}
	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			if err = consume(); err != nil {
				return out, err
			}
		} else if strings.HasPrefix(line, "data:") {
			data = append(data, strings.TrimSpace(strings.TrimPrefix(line, "data:")))
		}
	}
	if err = scanner.Err(); err != nil {
		return out, fmt.Errorf("read chat stream: %w", err)
	}
	if err = consume(); err != nil {
		return out, err
	}
	if !done {
		return out, io.ErrUnexpectedEOF
	}
	indexes := []int{}
	for i := range calls {
		indexes = append(indexes, i)
	}
	sort.Ints(indexes)
	for _, i := range indexes {
		c := calls[i]
		c.Name = localToolName(c.Name)
		if arguments[i] != "" {
			c.Arguments = json.RawMessage(arguments[i])
		}
		if c.ID == "" || c.Name == "" || !json.Valid(c.Arguments) {
			return out, fmt.Errorf("invalid tool call")
		}
		out.Message.Calls = append(out.Message.Calls, *c)
		if emit != nil {
			copy := *c
			emit(chat.Event{Type: "tool_call", Call: &copy})
		}
	}
	if err = meter.Report(ctx, "", "succeeded", meter.Billing{}, out.Usage); err != nil {
		return out, err
	}
	if emit != nil {
		emit(chat.Event{Type: "usage", Usage: &out.Usage})
		emit(chat.Event{Type: "done"})
	}
	return out, nil
}
