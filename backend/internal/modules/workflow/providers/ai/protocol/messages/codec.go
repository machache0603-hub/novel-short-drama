// Package messages 实现 Anthropic Messages 协议的普通与流式调用：content blocks、
// tool_use / tool_result 往返，并完整保留 thinking / redacted_thinking 块及 signature，
// 续轮时原样回传，不把上一轮简化为正文。
package messages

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

// DefaultMaxTokens 是 Messages 必填 max_tokens 的缺省值，沿用原有 16000。
const DefaultMaxTokens = 16000

// EmptyUserText 与旧实现一致：Messages 不接受空的用户消息。
const EmptyUserText = "请按系统指令执行。"

type Codec struct{}

func (Codec) Protocol() contract.Protocol { return contract.ProtocolMessages }

func userBlocks(text string, images []contract.Image) []any {
	if strings.TrimSpace(text) == "" {
		text = EmptyUserText
	}
	blocks := []any{}
	for _, img := range images {
		if img.Name != "" {
			blocks = append(blocks, map[string]any{"type": "text", "text": "【图片附件·" + img.Name + "】"})
		}
		blocks = append(blocks, map[string]any{"type": "image", "source": map[string]any{
			"type": "base64", "media_type": img.Mime, "data": base64.StdEncoding.EncodeToString(img.Data),
		}})
	}
	return append(blocks, map[string]any{"type": "text", "text": text})
}

func (Codec) Encode(call *contract.Call) (string, []byte, error) {
	req := call.Request
	messages := []map[string]any{}
	push := func(role string, blocks []any) {
		if len(blocks) == 0 {
			return
		}
		// 连续同角色（多个 tool_result）合并为一条，满足“工具结果紧跟在同一条用户消息中”。
		if n := len(messages); n > 0 && messages[n-1]["role"] == role {
			messages[n-1]["content"] = append(messages[n-1]["content"].([]any), blocks...)
			return
		}
		messages = append(messages, map[string]any{"role": role, "content": blocks})
	}
	lastUser := -1
	for i, m := range req.Messages {
		if m.Role == "user" {
			lastUser = i
		}
	}
	// turnStart 是本轮用户提问所在的编码后消息下标，用于在上一轮末尾放缓存断点。
	turnStart := -1
	for i, m := range req.Messages {
		switch m.Role {
		case "user":
			var images []contract.Image
			if i == lastUser {
				images = call.Images
				turnStart = len(messages)
				if n := len(messages); n > 0 && messages[n-1]["role"] == "user" {
					turnStart = n - 1
				}
			}
			push("user", userBlocks(m.Content, images))
		case "tool":
			push("user", []any{map[string]any{"type": "tool_result", "tool_use_id": m.CallID, "content": m.Content}})
		case "assistant":
			// 同一型号的上一轮内容块（含思考签名）原样回传；型号或协议不同则按正文与工具调用重建。
			if state, ok := contract.StateFor(m.State, contract.ProtocolMessages, call.Endpoint.Model); ok && len(state.Items) > 0 {
				var blocks []any
				if json.Unmarshal(state.Items, &blocks) == nil && len(blocks) > 0 {
					push("assistant", blocks)
					continue
				}
			}
			blocks := []any{}
			if m.Content != "" {
				blocks = append(blocks, map[string]any{"type": "text", "text": m.Content})
			}
			for _, c := range m.Calls {
				blocks = append(blocks, map[string]any{"type": "tool_use", "id": c.ID, "name": contract.WireToolName(c.Name), "input": c.Arguments})
			}
			push("assistant", blocks)
		}
	}
	limit := call.MaxOutput
	if limit <= 0 {
		limit = DefaultMaxTokens
	}
	payload := map[string]any{"model": call.Endpoint.Model, "max_tokens": limit, "messages": messages}
	cache := req.CacheKey != ""
	if req.System != "" {
		if cache {
			payload["system"] = []any{map[string]any{"type": "text", "text": req.System, "cache_control": ephemeral()}}
		} else {
			payload["system"] = req.System
		}
	}
	if call.Stream {
		payload["stream"] = true
	}
	if len(req.Tools) > 0 {
		tools := []any{}
		for _, t := range req.Tools {
			tools = append(tools, map[string]any{"name": contract.WireToolName(t.Name), "description": t.Description, "input_schema": t.Input})
		}
		// 没有系统提示词时，工具定义末尾作为固定前缀的缓存断点（工具在前缀最前面）。
		if cache && req.System == "" {
			tools[len(tools)-1].(map[string]any)["cache_control"] = ephemeral()
		}
		payload["tools"] = tools
	}
	// 多轮对话：在上一轮末尾和本次请求末尾各放一个断点（连同系统提示词共 3 个，上限 4 个）；
	// 下一次请求只要前缀不变，就能从这些位置读取缓存。思考块不能带断点，取其后的最后一个普通块。
	if cache {
		if turnStart > 0 {
			markCache(messages[turnStart-1])
		}
		if len(messages) > 0 {
			markCache(messages[len(messages)-1])
		}
	}
	for k, v := range call.Extra {
		payload[k] = v
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return "", nil, fmt.Errorf("marshal anthropic request: %w", err)
	}
	return transport.MessagesURL(call.Endpoint.Base), body, nil
}

func ephemeral() map[string]any { return map[string]any{"type": "ephemeral"} }

// markCache 给消息的最后一个可缓存内容块加缓存断点；内容块是原样回传的上一轮状态时先复制，不改动保存的数据。
func markCache(message map[string]any) {
	blocks, ok := message["content"].([]any)
	if !ok {
		return
	}
	for i := len(blocks) - 1; i >= 0; i-- {
		block, ok := blocks[i].(map[string]any)
		if !ok {
			continue
		}
		switch block["type"] {
		case "text", "image", "tool_use", "tool_result":
			copied := make(map[string]any, len(block)+1)
			for k, v := range block {
				copied[k] = v
			}
			copied["cache_control"] = ephemeral()
			blocks[i] = copied
			return
		}
	}
}

// usage：input_tokens 不含缓存写入与读取部分，三者相加才是本次输入总量；output_tokens 已含思考。
type usage struct {
	Input         *int `json:"input_tokens"`
	CacheCreation *int `json:"cache_creation_input_tokens"`
	CacheRead     *int `json:"cache_read_input_tokens"`
	Output        *int `json:"output_tokens"`
}

func (u *usage) merge(next usage) {
	if next.Input != nil {
		u.Input = next.Input
	}
	if next.CacheCreation != nil {
		u.CacheCreation = next.CacheCreation
	}
	if next.CacheRead != nil {
		u.CacheRead = next.CacheRead
	}
	if next.Output != nil {
		u.Output = next.Output
	}
}

// TokenUsage 换算为计费用量：输入 = input + 缓存写入 + 缓存读取；输出按上游累计值。
func (u usage) TokenUsage() meter.TokenUsage {
	out := meter.TokenUsage{Output: u.Output, CacheCreation: u.CacheCreation, CacheRead: u.CacheRead}
	if u.Input != nil {
		total := *u.Input
		for _, part := range []*int{u.CacheCreation, u.CacheRead} {
			if part != nil {
				total += *part
			}
		}
		out.Input = &total
	}
	if out.Input != nil && out.Output != nil {
		sum := *out.Input + *out.Output
		out.Total = &sum
	}
	return out
}

type block struct {
	Type      string          `json:"type"`
	Text      string          `json:"text,omitempty"`
	ID        string          `json:"id,omitempty"`
	Name      string          `json:"name,omitempty"`
	Input     json.RawMessage `json:"input,omitempty"`
	Thinking  *string         `json:"thinking,omitempty"`
	Signature *string         `json:"signature,omitempty"`
	Data      string          `json:"data,omitempty"`
}

func hasError(raw json.RawMessage) bool { return len(raw) > 0 && string(raw) != "null" }

func result(call *contract.Call, blocks []json.RawMessage, stop string, u usage) (chat.Result, error) {
	var out chat.Result
	out.Message.Role = "assistant"
	if stop == "refusal" {
		return out, fmt.Errorf("claude 基于安全策略拒绝了本次请求,请调整任务内容后重试")
	}
	var text strings.Builder
	calls := []chat.Call{}
	keep := false
	for _, raw := range blocks {
		var b block
		if json.Unmarshal(raw, &b) != nil {
			return out, fmt.Errorf("parse anthropic content block")
		}
		switch b.Type {
		case "text":
			text.WriteString(b.Text)
		case "tool_use":
			calls = append(calls, chat.Call{ID: b.ID, Name: b.Name, Arguments: b.Input})
			keep = true
		case "thinking", "redacted_thinking":
			keep = true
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
	if keep {
		items, _ := json.Marshal(blocks)
		out.Message.State = contract.EncodeState(contract.State{Protocol: contract.ProtocolMessages, Model: call.Endpoint.Model, Items: items})
	}
	out.Usage = u.TokenUsage()
	return out, nil
}

func (Codec) Decode(call *contract.Call, body []byte) (chat.Result, error) {
	var resp struct {
		Content    []json.RawMessage `json:"content"`
		StopReason string            `json:"stop_reason"`
		Usage      usage             `json:"usage"`
		Error      json.RawMessage   `json:"error"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return chat.Result{}, fmt.Errorf("parse anthropic response: %w", err)
	}
	if hasError(resp.Error) {
		return chat.Result{}, fmt.Errorf("anthropic api returned an error")
	}
	return result(call, resp.Content, resp.StopReason, resp.Usage)
}

type streamBlock struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     json.RawMessage `json:"input"`
	Thinking  string          `json:"thinking"`
	Signature string          `json:"signature"`
	Data      string          `json:"data"`
}

type building struct {
	head      streamBlock
	rawHead   json.RawMessage
	text      strings.Builder
	thinking  strings.Builder
	signature strings.Builder
	partial   strings.Builder
}

func (b *building) raw() (json.RawMessage, error) {
	var v any
	switch b.head.Type {
	case "text":
		v = map[string]any{"type": "text", "text": b.text.String()}
	case "thinking":
		v = map[string]any{"type": "thinking", "thinking": b.thinking.String(), "signature": b.signature.String()}
	case "redacted_thinking":
		v = map[string]any{"type": "redacted_thinking", "data": b.head.Data}
	case "tool_use":
		input := json.RawMessage(b.partial.String())
		if len(input) == 0 {
			input = b.head.Input
		}
		if len(input) == 0 {
			input = json.RawMessage(`{}`)
		}
		if !json.Valid(input) {
			return nil, fmt.Errorf("invalid tool call")
		}
		v = map[string]any{"type": "tool_use", "id": b.head.ID, "name": b.head.Name, "input": input}
	default:
		// 未识别的块类型（如服务器工具）按上游原始 JSON 保留，保证续轮完整。
		return b.rawHead, nil
	}
	return json.Marshal(v)
}

// DecodeStream 重建完整内容块：文本增量回调，思考与签名仅保存为续轮状态；
// message_start 给出输入用量，message_delta 的用量为累计值（覆盖而不累加）。
func (Codec) DecodeStream(call *contract.Call, body io.Reader, emit func(chat.Event)) (chat.Result, error) {
	blocks := map[int]*building{}
	finished := map[int]json.RawMessage{}
	u := usage{}
	stop := ""
	done := false
	textBytes := 0
	err := transport.SSE(body, 16<<20, func(_ string, data string) (bool, error) {
		var event struct {
			Type    string          `json:"type"`
			Index   int             `json:"index"`
			Error   json.RawMessage `json:"error"`
			Usage   *usage          `json:"usage"`
			Message struct {
				Usage usage `json:"usage"`
			} `json:"message"`
			Block json.RawMessage `json:"content_block"`
			Delta struct {
				Type       string `json:"type"`
				Text       string `json:"text"`
				Partial    string `json:"partial_json"`
				Thinking   string `json:"thinking"`
				Signature  string `json:"signature"`
				StopReason string `json:"stop_reason"`
			} `json:"delta"`
		}
		if err := json.Unmarshal([]byte(data), &event); err != nil {
			return false, fmt.Errorf("parse anthropic event: %w", err)
		}
		if event.Type == "error" || hasError(event.Error) {
			return false, fmt.Errorf("anthropic upstream stream error")
		}
		switch event.Type {
		case "message_start":
			u.merge(event.Message.Usage)
		case "content_block_start":
			var head streamBlock
			if err := json.Unmarshal(event.Block, &head); err != nil {
				return false, fmt.Errorf("parse anthropic content block: %w", err)
			}
			b := &building{head: head, rawHead: append(json.RawMessage(nil), event.Block...)}
			b.text.WriteString(head.Text)
			b.thinking.WriteString(head.Thinking)
			b.signature.WriteString(head.Signature)
			blocks[event.Index] = b
			if head.Type == "text" && head.Text != "" && emit != nil {
				emit(chat.Event{Type: "text_delta", Text: head.Text})
			}
		case "content_block_delta":
			b := blocks[event.Index]
			if b == nil {
				return false, fmt.Errorf("anthropic delta without block")
			}
			switch event.Delta.Type {
			case "text_delta":
				textBytes += len(event.Delta.Text)
				if textBytes > contract.MaxTextBytes {
					return false, fmt.Errorf("chat text too large")
				}
				b.text.WriteString(event.Delta.Text)
				if event.Delta.Text != "" && emit != nil {
					emit(chat.Event{Type: "text_delta", Text: event.Delta.Text})
				}
			case "input_json_delta":
				b.partial.WriteString(event.Delta.Partial)
				if b.partial.Len() > contract.MaxArgumentsBytes {
					return false, fmt.Errorf("tool arguments too large")
				}
			case "thinking_delta":
				b.thinking.WriteString(event.Delta.Thinking)
			case "signature_delta":
				b.signature.WriteString(event.Delta.Signature)
			}
		case "content_block_stop":
			b := blocks[event.Index]
			if b == nil {
				return false, fmt.Errorf("anthropic stop without block")
			}
			raw, err := b.raw()
			if err != nil {
				return false, err
			}
			finished[event.Index] = raw
			delete(blocks, event.Index)
		case "message_delta":
			if event.Delta.StopReason != "" {
				stop = event.Delta.StopReason
			}
			if event.Usage != nil {
				u.merge(*event.Usage)
			}
		case "message_stop":
			done = true
			return false, nil
		}
		return true, nil
	})
	if err != nil {
		return chat.Result{}, err
	}
	if !done {
		return chat.Result{}, io.ErrUnexpectedEOF
	}
	// 个别网关省略 content_block_stop：在 message_stop 时把仍在构建的块收尾。
	for i, b := range blocks {
		raw, err := b.raw()
		if err != nil {
			return chat.Result{}, err
		}
		finished[i] = raw
	}
	indexes := make([]int, 0, len(finished))
	for i := range finished {
		indexes = append(indexes, i)
	}
	sort.Ints(indexes)
	ordered := make([]json.RawMessage, 0, len(indexes))
	for _, i := range indexes {
		ordered = append(ordered, finished[i])
	}
	return result(call, ordered, stop, u)
}
