// Package responses 实现 OpenAI Responses 协议的普通与流式调用：
// 函数工具请求、function_call_output 回传，以及按无状态方式（store:false + 加密推理内容）
// 原样回传上一轮输出项（reasoning / function_call / message）以保持多轮续接。
package responses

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

type Codec struct{}

func (Codec) Protocol() contract.Protocol { return contract.ProtocolResponses }

func userItem(text string, images []contract.Image) map[string]any {
	content := []any{map[string]any{"type": "input_text", "text": text}}
	for _, img := range images {
		if img.Name != "" {
			content = append(content, map[string]any{"type": "input_text", "text": "【图片附件·" + img.Name + "】"})
		}
		content = append(content, map[string]any{"type": "input_image", "image_url": "data:" + img.Mime + ";base64," + base64.StdEncoding.EncodeToString(img.Data)})
	}
	return map[string]any{"role": "user", "content": content}
}

func (Codec) Encode(call *contract.Call) (string, []byte, error) {
	req := call.Request
	input := []any{}
	lastUser := -1
	for i, m := range req.Messages {
		if m.Role == "user" {
			lastUser = i
		}
	}
	for i, m := range req.Messages {
		switch m.Role {
		case "user":
			var images []contract.Image
			if i == lastUser {
				images = call.Images
			}
			input = append(input, userItem(m.Content, images))
		case "tool":
			input = append(input, map[string]any{"type": "function_call_output", "call_id": m.CallID, "output": m.Content})
		case "assistant":
			// 同一型号的上一轮输出项（含 reasoning 加密内容）原样回传，不能简化为正文。
			if state, ok := contract.StateFor(m.State, contract.ProtocolResponses, call.Endpoint.Model); ok && len(state.Items) > 0 {
				var items []json.RawMessage
				if json.Unmarshal(state.Items, &items) == nil {
					for _, item := range items {
						input = append(input, item)
					}
					continue
				}
			}
			if m.Content != "" {
				input = append(input, map[string]any{"role": "assistant", "content": []any{map[string]any{"type": "output_text", "text": m.Content}}})
			}
			for _, c := range m.Calls {
				input = append(input, map[string]any{"type": "function_call", "call_id": c.ID, "name": contract.WireToolName(c.Name), "arguments": string(c.Arguments)})
			}
		}
	}
	payload := map[string]any{
		"model":   call.Endpoint.Model,
		"input":   input,
		"store":   false,
		"include": []string{"reasoning.encrypted_content"},
	}
	if req.System != "" {
		payload["instructions"] = req.System
	}
	if call.MaxOutput > 0 {
		payload["max_output_tokens"] = call.MaxOutput
	}
	if call.Stream {
		payload["stream"] = true
	}
	if len(req.Tools) > 0 {
		tools := []any{}
		for _, t := range req.Tools {
			tools = append(tools, map[string]any{"type": "function", "name": contract.WireToolName(t.Name), "description": t.Description, "parameters": t.Input, "strict": false})
		}
		payload["tools"] = tools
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
		return "", nil, fmt.Errorf("marshal responses request: %w", err)
	}
	return transport.TrimBase(call.Endpoint.Base) + "/responses", body, nil
}

type usage struct {
	Input  *int `json:"input_tokens"`
	Output *int `json:"output_tokens"`
	Total  *int `json:"total_tokens"`
}

type response struct {
	Status string            `json:"status"`
	Output []json.RawMessage `json:"output"`
	Usage  *usage            `json:"usage"`
	Error  json.RawMessage   `json:"error"`
}

type item struct {
	Type      string `json:"type"`
	CallID    string `json:"call_id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
	Content   []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
}

func hasError(raw json.RawMessage) bool { return len(raw) > 0 && string(raw) != "null" }

// usage 中 input_tokens 已包含缓存命中部分，output_tokens 已包含推理 Token，不再另加。
func toTokenUsage(u *usage) meter.TokenUsage {
	if u == nil {
		return meter.TokenUsage{}
	}
	return meter.TokenUsage{Input: u.Input, Output: u.Output, Total: u.Total}
}

func result(call *contract.Call, output []json.RawMessage, u *usage) (chat.Result, error) {
	var out chat.Result
	out.Message.Role = "assistant"
	var text strings.Builder
	calls := []chat.Call{}
	for _, raw := range output {
		var it item
		if json.Unmarshal(raw, &it) != nil {
			return out, fmt.Errorf("parse responses output item")
		}
		switch it.Type {
		case "message":
			for _, part := range it.Content {
				if part.Type == "output_text" {
					text.WriteString(part.Text)
				}
			}
		case "function_call":
			calls = append(calls, chat.Call{ID: it.CallID, Name: it.Name, Arguments: json.RawMessage(it.Arguments)})
		}
	}
	if text.Len() > contract.MaxTextBytes {
		return out, fmt.Errorf("chat text too large")
	}
	finished, err := contract.FinishCalls(calls)
	if err != nil {
		return out, err
	}
	out.Message.Content = text.String()
	out.Message.Calls = finished
	if len(output) > 0 {
		items, _ := json.Marshal(output)
		out.Message.State = contract.EncodeState(contract.State{Protocol: contract.ProtocolResponses, Model: call.Endpoint.Model, Items: items})
	}
	out.Usage = toTokenUsage(u)
	return out, nil
}

func (Codec) Decode(call *contract.Call, body []byte) (chat.Result, error) {
	var resp response
	if err := json.Unmarshal(body, &resp); err != nil {
		return chat.Result{}, fmt.Errorf("parse responses response: %w", err)
	}
	if hasError(resp.Error) || resp.Status == "failed" || resp.Status == "cancelled" {
		return chat.Result{}, fmt.Errorf("responses api returned an error")
	}
	return result(call, resp.Output, resp.Usage)
}

type streamEvent struct {
	Type        string          `json:"type"`
	Delta       string          `json:"delta"`
	OutputIndex int             `json:"output_index"`
	Item        json.RawMessage `json:"item"`
	Response    *response       `json:"response"`
}

// DecodeStream 以 response.completed / response.incomplete 携带的完整 response 为准取输出项与用量；
// 若该事件未带输出项，则用逐个 response.output_item.done 收集到的项（按 output_index 排序）。
func (Codec) DecodeStream(call *contract.Call, body io.Reader, emit func(chat.Event)) (chat.Result, error) {
	items := map[int]json.RawMessage{}
	var final *response
	textBytes := 0
	err := transport.SSE(body, 16<<20, func(_ string, data string) (bool, error) {
		if data == "[DONE]" {
			return false, nil
		}
		var event streamEvent
		if err := json.Unmarshal([]byte(data), &event); err != nil {
			return false, fmt.Errorf("parse responses event: %w", err)
		}
		switch event.Type {
		case "response.output_text.delta":
			textBytes += len(event.Delta)
			if textBytes > contract.MaxTextBytes {
				return false, fmt.Errorf("chat text too large")
			}
			if event.Delta != "" && emit != nil {
				emit(chat.Event{Type: "text_delta", Text: event.Delta})
			}
		case "response.output_item.done":
			if len(event.Item) > 0 {
				items[event.OutputIndex] = event.Item
			}
		case "response.completed", "response.incomplete":
			if event.Response == nil {
				return false, fmt.Errorf("responses completion without response")
			}
			final = event.Response
			return false, nil
		case "response.failed", "error":
			return false, fmt.Errorf("responses upstream stream error")
		}
		return true, nil
	})
	if err != nil {
		return chat.Result{}, err
	}
	if final == nil {
		return chat.Result{}, io.ErrUnexpectedEOF
	}
	output := final.Output
	if len(output) == 0 && len(items) > 0 {
		indexes := make([]int, 0, len(items))
		for i := range items {
			indexes = append(indexes, i)
		}
		sort.Ints(indexes)
		for _, i := range indexes {
			output = append(output, items[i])
		}
	}
	return result(call, output, final.Usage)
}
