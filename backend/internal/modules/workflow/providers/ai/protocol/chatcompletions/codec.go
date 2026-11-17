// Package chatcompletions 实现 OpenAI Chat Completions 协议（含各家兼容实现）的
// 普通与流式调用、工具调用往返，以及 DeepSeek 等返回的 reasoning_content 续轮回传。
package chatcompletions

import (
	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/modules/workflow/providers/ai/transport"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"sort"
	"strings"
)

// EmptyPromptFallback 与旧实现一致：空输入时不改写（Chat Completions 接受空内容）。
type Codec struct{}

func (Codec) Protocol() contract.Protocol { return contract.ProtocolChatCompletions }

func userContent(text string, images []contract.Image) any {
	if len(images) == 0 {
		return text
	}
	content := []any{map[string]any{"type": "text", "text": text}}
	for _, img := range images {
		if img.Name != "" {
			content = append(content, map[string]any{"type": "text", "text": "【图片附件·" + img.Name + "】"})
		}
		content = append(content, map[string]any{"type": "image_url", "image_url": map[string]any{
			"url": "data:" + img.Mime + ";base64," + base64.StdEncoding.EncodeToString(img.Data),
		}})
	}
	return content
}

func (Codec) Encode(call *contract.Call) (string, []byte, error) {
	req := call.Request
	payload := map[string]any{"model": call.Endpoint.Model}
	messages := []any{}
	if req.System != "" {
		messages = append(messages, map[string]any{"role": "system", "content": req.System})
	}
	lastUser := -1
	for i, m := range req.Messages {
		if m.Role == "user" {
			lastUser = i
		}
	}
	for i, m := range req.Messages {
		item := map[string]any{"role": m.Role, "content": m.Content}
		switch m.Role {
		case "user":
			if i == lastUser {
				item["content"] = userContent(m.Content, call.Images)
			}
		case "tool":
			item["tool_call_id"] = m.CallID
		case "assistant":
			if len(m.Calls) > 0 {
				calls := []any{}
				for _, c := range m.Calls {
					calls = append(calls, map[string]any{"id": c.ID, "type": "function", "function": map[string]any{"name": contract.WireToolName(c.Name), "arguments": string(c.Arguments)}})
				}
				item["tool_calls"] = calls
			}
			if call.ReplayReasoning {
				if state, ok := contract.StateFor(m.State, contract.ProtocolChatCompletions, call.Endpoint.Model); ok && state.Reasoning != "" {
					item["reasoning_content"] = state.Reasoning
				}
			}
		}
		messages = append(messages, item)
	}
	payload["messages"] = messages
	if call.MaxOutput > 0 && call.OutputParam != "" {
		payload[call.OutputParam] = call.MaxOutput
	}
	if call.Stream {
		payload["stream"] = true
		payload["stream_options"] = map[string]bool{"include_usage": true}
	}
	if len(req.Tools) > 0 {
		items := []any{}
		for _, t := range req.Tools {
			items = append(items, map[string]any{"type": "function", "function": map[string]any{"name": contract.WireToolName(t.Name), "description": t.Description, "parameters": t.Input}})
		}
		payload["tools"] = items
	}
	// 多轮对话：OpenAI 按 prompt_cache_key 把相同前缀路由到同一缓存。只对 OpenAI 系列的标准接口发送，
	// 中转站可能拒绝未知字段；其他服务按前缀自动缓存，无需额外字段。
	if req.CacheKey != "" && call.Family == contract.FamilyOpenAI && call.Gateway == contract.GatewayStandard {
		payload["prompt_cache_key"] = req.CacheKey
	}
	for k, v := range call.Extra {
		payload[k] = v
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return "", nil, fmt.Errorf("marshal chat request: %w", err)
	}
	return transport.TrimBase(call.Endpoint.Base) + "/chat/completions", body, nil
}

type wireCall struct {
	Index    int    `json:"index"`
	ID       string `json:"id"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

type wireMessage struct {
	Content   *string    `json:"content"`
	Reasoning string     `json:"reasoning_content"`
	Calls     []wireCall `json:"tool_calls"`
}

type wireResponse struct {
	Choices []struct {
		Index   int         `json:"index"`
		Message wireMessage `json:"message"`
		Delta   wireMessage `json:"delta"`
		Finish  *string     `json:"finish_reason"`
	} `json:"choices"`
	Usage *meter.TokenUsage `json:"usage"`
	Error json.RawMessage   `json:"error"`
}

func hasError(raw json.RawMessage) bool { return len(raw) > 0 && string(raw) != "null" }

func finish(call *contract.Call, text, reasoning string, calls []chat.Call, usage meter.TokenUsage) (chat.Result, error) {
	var out chat.Result
	out.Message.Role = "assistant"
	out.Message.Content = text
	finished, err := contract.FinishCalls(calls)
	if err != nil {
		return out, err
	}
	out.Message.Calls = finished
	out.Message.State = contract.EncodeState(contract.State{Protocol: contract.ProtocolChatCompletions, Model: call.Endpoint.Model, Reasoning: reasoning})
	out.Usage = usage
	return out, nil
}

func (Codec) Decode(call *contract.Call, body []byte) (chat.Result, error) {
	var resp wireResponse
	if err := json.Unmarshal(body, &resp); err != nil {
		return chat.Result{}, fmt.Errorf("parse ai response: %w", err)
	}
	if hasError(resp.Error) {
		return chat.Result{}, fmt.Errorf("ai api returned an error")
	}
	if len(resp.Choices) == 0 {
		return chat.Result{}, fmt.Errorf("ai api returned no choices")
	}
	m := resp.Choices[0].Message
	text := ""
	if m.Content != nil {
		text = *m.Content
	}
	calls := make([]chat.Call, 0, len(m.Calls))
	for _, c := range m.Calls {
		calls = append(calls, chat.Call{ID: c.ID, Name: c.Function.Name, Arguments: json.RawMessage(c.Function.Arguments)})
	}
	usage := meter.TokenUsage{}
	if resp.Usage != nil {
		usage = *resp.Usage
	}
	return finish(call, text, m.Reasoning, calls, usage)
}

// DecodeStream 解析 SSE：正文增量逐段回调；reasoning_content 只保存为续轮状态；
// usage 以最后一次出现的完整统计为准（各块要么为空、要么为累计值，不累加）。
func (Codec) DecodeStream(call *contract.Call, body io.Reader, emit func(chat.Event)) (chat.Result, error) {
	var text, reasoning strings.Builder
	calls := map[int]*chat.Call{}
	arguments := map[int]*strings.Builder{}
	usage := meter.TokenUsage{}
	done, finished := false, false
	err := transport.SSE(body, 8<<20, func(_ string, data string) (bool, error) {
		if data == "[DONE]" {
			done = true
			return false, nil
		}
		var event wireResponse
		if err := json.Unmarshal([]byte(data), &event); err != nil {
			return false, fmt.Errorf("parse chat event: %w", err)
		}
		if hasError(event.Error) {
			return false, fmt.Errorf("chat upstream stream error")
		}
		if event.Usage != nil {
			if in, outTokens := event.Usage.Counts(); in != nil || outTokens != nil {
				usage = *event.Usage
			}
		}
		for _, choice := range event.Choices {
			if choice.Index != 0 {
				continue
			}
			if choice.Finish != nil && *choice.Finish != "" {
				finished = true
			}
			delta := ""
			if choice.Delta.Content != nil {
				delta = *choice.Delta.Content
			}
			reasoning.WriteString(choice.Delta.Reasoning)
			for _, v := range choice.Delta.Calls {
				c := calls[v.Index]
				if c == nil {
					c = &chat.Call{}
					calls[v.Index] = c
					arguments[v.Index] = &strings.Builder{}
				}
				c.ID += v.ID
				c.Name += v.Function.Name
				arguments[v.Index].WriteString(v.Function.Arguments)
				if arguments[v.Index].Len() > contract.MaxArgumentsBytes {
					return false, fmt.Errorf("tool arguments too large")
				}
			}
			if len(calls) > contract.MaxToolCalls {
				return false, fmt.Errorf("too many model tool calls")
			}
			if text.Len()+reasoning.Len()+len(delta) > contract.MaxTextBytes*2 || text.Len()+len(delta) > contract.MaxTextBytes {
				return false, fmt.Errorf("chat text too large")
			}
			text.WriteString(delta)
			if delta != "" && emit != nil {
				emit(chat.Event{Type: "text_delta", Text: delta})
			}
		}
		return true, nil
	})
	if err != nil {
		return chat.Result{}, err
	}
	// 部分兼容实现不发送 [DONE]；已收到结束原因时视为完整结束。
	if !done && !finished {
		return chat.Result{}, io.ErrUnexpectedEOF
	}
	indexes := make([]int, 0, len(calls))
	for i := range calls {
		indexes = append(indexes, i)
	}
	sort.Ints(indexes)
	ordered := make([]chat.Call, 0, len(indexes))
	for _, i := range indexes {
		c := *calls[i]
		c.Arguments = json.RawMessage(arguments[i].String())
		ordered = append(ordered, c)
	}
	return finish(call, text.String(), reasoning.String(), ordered, usage)
}
