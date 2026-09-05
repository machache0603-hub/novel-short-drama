package workflow

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"backend/internal/pkg/netguard"
)

// AIProvider 第三方 AI 的最小抽象:输入指令与上游文本,返回输出与消耗 token 数。
type AIProvider interface {
	Name() string
	Generate(ctx context.Context, instruction, input string) (output string, tokens int, err error)
}

// imageInput 一张随任务下发的图片附件;name 随请求以文本标签下发,
// 提示词里可用【图片附件·名称】指代具体某张图。
type imageInput struct {
	name string
	mime string
	data []byte
}

// visionCapable 支持图片输入的执行器(OpenAI 兼容与 Claude 原生实现均支持);
// 不实现该接口的执行器(如内置模拟)在运行时忽略图片并记日志。
type visionCapable interface {
	GenerateWithImages(ctx context.Context, instruction, input string, images []imageInput) (string, int, error)
}

// newHTTPProvider 按接口地址选择协议:Anthropic(Claude)走原生 Messages API,
// 其余(DeepSeek / Kimi / 通义 / OpenAI 等)走 OpenAI 兼容的 chat/completions。
func newHTTPProvider(apiBase, apiKey, model string) AIProvider {
	if isAnthropicBase(apiBase) {
		return newAnthropicProvider(apiBase, apiKey, model)
	}
	return newOpenAIProvider(apiBase, apiKey, model)
}

// newUserHTTPProvider 用于用户自行填写的接口地址：每次拨号都重新校验解析结果，
// 并直接连接已校验的公网 IP，阻断 DNS 重绑定和访问云元数据/内网地址。
func newUserHTTPProvider(apiBase, apiKey, model string) AIProvider {
	if isAnthropicBase(apiBase) {
		p := newAnthropicProvider(apiBase, apiKey, model)
		p.client = publicOnlyHTTPClient(300 * time.Second)
		return p
	}
	p := newOpenAIProvider(apiBase, apiKey, model).(*openAIProvider)
	p.client = publicOnlyHTTPClient(120 * time.Second)
	return p
}

func publicOnlyHTTPClient(timeout time.Duration) *http.Client {
	transport := &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil {
				return nil, fmt.Errorf("invalid ai endpoint: %w", err)
			}
			ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
			if err != nil {
				return nil, fmt.Errorf("resolve ai endpoint: %w", err)
			}
			for _, item := range ips {
				if isPublicAIIP(item.IP) {
					return (&net.Dialer{Timeout: 10 * time.Second}).DialContext(ctx, network, net.JoinHostPort(item.IP.String(), port))
				}
			}
			return nil, fmt.Errorf("ai endpoint resolves to a blocked network")
		},
		TLSHandshakeTimeout: 10 * time.Second,
	}
	return &http.Client{
		Timeout:   timeout,
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 || req.URL.Scheme != "https" || len(via) == 0 ||
				!strings.EqualFold(req.URL.Hostname(), via[0].URL.Hostname()) {
				return fmt.Errorf("blocked ai endpoint redirect")
			}
			return nil
		},
	}
}

func isPublicAIIP(ip net.IP) bool {
	return netguard.IsPublicIP(ip)
}

func isAnthropicBase(base string) bool {
	u, err := url.Parse(strings.TrimSpace(base))
	if err != nil || u.Host == "" {
		return strings.Contains(base, "anthropic.com")
	}
	host := strings.ToLower(u.Host)
	return host == "anthropic.com" || strings.HasSuffix(host, ".anthropic.com")
}

// newOpenAIProvider 创建 OpenAI 兼容接口的执行器(DeepSeek / Qwen 等通用)。
func newOpenAIProvider(apiBase, apiKey, model string) AIProvider {
	return &openAIProvider{
		base:   strings.TrimRight(apiBase, "/"),
		key:    apiKey,
		model:  model,
		client: &http.Client{Timeout: 120 * time.Second},
	}
}

/* ---------- 内置模拟(无 API Key 时) ---------- */

type mockProvider struct{}

func (mockProvider) Name() string { return "内置模拟" }

func (mockProvider) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	// 模拟 0.8~1.8 秒的处理耗时,可被停止操作打断
	d := time.Duration(800+rand.Intn(1000)) * time.Millisecond
	select {
	case <-ctx.Done():
		return "", 0, ctx.Err()
	case <-time.After(d):
	}
	instr, prompt := splitInstruction(instruction)
	var b strings.Builder
	b.WriteString("【模拟输出】已按指令处理输入。\n")
	if instr != "" {
		b.WriteString("任务指令(仅本任务生效):" + firstLine(instr) + "\n")
	}
	b.WriteString("本任务提示词:" + firstLine(prompt) + "\n")
	fmt.Fprintf(&b, "输入规模:%d 字。\n(在根目录 .env 为服务商配置 Key 后,此节点将调用真实模型)",
		utf8.RuneCountInString(input))
	return b.String(), utf8.RuneCountInString(input)/3 + 120, nil
}

func firstLine(s string) string {
	if i := strings.IndexByte(s, '\n'); i > 0 {
		return s[:i]
	}
	return s
}

/* ---------- OpenAI 兼容接口(DeepSeek / Qwen 等均支持) ---------- */

type openAIProvider struct {
	base   string
	key    string
	model  string
	client *http.Client
}

func (p *openAIProvider) Name() string { return p.model }

type chatReq struct {
	Model    string    `json:"model"`
	Messages []chatMsg `json:"messages"`
}

type chatMsg struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type chatResp struct {
	Choices []struct {
		Message chatMsg `json:"message"`
	} `json:"choices"`
	Usage struct {
		TotalTokens int `json:"total_tokens"`
	} `json:"usage"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

/* ---------- Anthropic 原生 Messages API(Claude 系列) ---------- */

// anthropicProvider Claude 的原生接口:POST /v1/messages,
// 鉴权用 x-api-key 头 + anthropic-version,与 OpenAI 格式不兼容,需单独实现。
type anthropicProvider struct {
	base   string
	key    string
	model  string
	client *http.Client
}

func newAnthropicProvider(apiBase, apiKey, model string) *anthropicProvider {
	base := strings.TrimRight(strings.TrimSpace(apiBase), "/")
	base = strings.TrimSuffix(base, "/v1") // 容忍误填成 https://api.anthropic.com/v1
	return &anthropicProvider{
		base:   base,
		key:    apiKey,
		model:  model,
		client: &http.Client{Timeout: 300 * time.Second}, // Claude 长任务单次请求可能较久
	}
}

func (p *anthropicProvider) Name() string { return p.model }

type anthropicMsg struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type anthropicReq struct {
	Model     string         `json:"model"`
	MaxTokens int            `json:"max_tokens"`
	System    string         `json:"system,omitempty"`
	Messages  []anthropicMsg `json:"messages"`
}

type anthropicResp struct {
	Content []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
	StopReason string `json:"stop_reason"`
	Usage      struct {
		InputTokens  int `json:"input_tokens"`
		OutputTokens int `json:"output_tokens"`
	} `json:"usage"`
	Error *struct {
		Type    string `json:"type"`
		Message string `json:"message"`
	} `json:"error"`
}

func (p *anthropicProvider) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	if strings.TrimSpace(input) == "" {
		input = "请按系统指令执行。" // Messages API 不接受空的用户消息
	}
	body, err := json.Marshal(anthropicReq{
		Model:     p.model,
		MaxTokens: 16000,
		System:    instruction,
		Messages:  []anthropicMsg{{Role: "user", Content: input}},
	})
	if err != nil {
		return "", 0, fmt.Errorf("marshal anthropic request: %w", err)
	}
	return p.doMessages(ctx, body)
}

// GenerateWithImages 多模态输入:图片以 base64 内容块随用户消息发送(Claude 原生格式)。
func (p *anthropicProvider) GenerateWithImages(ctx context.Context, instruction, input string, images []imageInput) (string, int, error) {
	if strings.TrimSpace(input) == "" {
		input = "请按系统指令执行。"
	}
	content := make([]any, 0, len(images)*2+1)
	for _, img := range images {
		if img.name != "" {
			content = append(content, map[string]any{"type": "text", "text": "【图片附件·" + img.name + "】"})
		}
		content = append(content, map[string]any{
			"type": "image",
			"source": map[string]any{
				"type":       "base64",
				"media_type": img.mime,
				"data":       base64.StdEncoding.EncodeToString(img.data),
			},
		})
	}
	content = append(content, map[string]any{"type": "text", "text": input})
	body, err := json.Marshal(map[string]any{
		"model":      p.model,
		"max_tokens": 16000,
		"system":     instruction,
		"messages":   []any{map[string]any{"role": "user", "content": content}},
	})
	if err != nil {
		return "", 0, fmt.Errorf("marshal anthropic request: %w", err)
	}
	return p.doMessages(ctx, body)
}

func (p *anthropicProvider) doMessages(ctx context.Context, body []byte) (string, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.base+"/v1/messages", bytes.NewReader(body))
	if err != nil {
		return "", 0, fmt.Errorf("build anthropic request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-key", p.key)
	req.Header.Set("anthropic-version", "2023-06-01")

	resp, err := p.client.Do(req)
	if err != nil {
		return "", 0, fmt.Errorf("call anthropic api: %w", err)
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return "", 0, fmt.Errorf("read anthropic response: %w", err)
	}
	var ar anthropicResp
	if err := json.Unmarshal(raw, &ar); err != nil {
		return "", 0, fmt.Errorf("parse anthropic response (http %d): %w", resp.StatusCode, err)
	}
	if ar.Error != nil {
		return "", 0, fmt.Errorf("anthropic api error (http %d, %s): %s", resp.StatusCode, ar.Error.Type, ar.Error.Message)
	}
	if ar.StopReason == "refusal" {
		return "", 0, fmt.Errorf("claude 基于安全策略拒绝了本次请求,请调整任务内容后重试")
	}
	var b strings.Builder
	for _, block := range ar.Content {
		if block.Type == "text" {
			b.WriteString(block.Text)
		}
	}
	if b.Len() == 0 {
		return "", 0, fmt.Errorf("anthropic api 响应中没有文本内容 (http %d)", resp.StatusCode)
	}
	return b.String(), ar.Usage.InputTokens + ar.Usage.OutputTokens, nil
}

func (p *openAIProvider) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	body, err := json.Marshal(chatReq{
		Model: p.model,
		Messages: []chatMsg{
			{Role: "system", Content: instruction},
			{Role: "user", Content: input},
		},
	})
	if err != nil {
		return "", 0, fmt.Errorf("marshal chat request: %w", err)
	}
	return p.doChat(ctx, body)
}

// GenerateWithImages 多模态输入:图片以 data URI 随用户消息发送(OpenAI 兼容 vision 格式)。
func (p *openAIProvider) GenerateWithImages(ctx context.Context, instruction, input string, images []imageInput) (string, int, error) {
	content := []any{map[string]any{"type": "text", "text": input}}
	for _, img := range images {
		if img.name != "" {
			content = append(content, map[string]any{"type": "text", "text": "【图片附件·" + img.name + "】"})
		}
		content = append(content, map[string]any{
			"type": "image_url",
			"image_url": map[string]any{
				"url": "data:" + img.mime + ";base64," + base64.StdEncoding.EncodeToString(img.data),
			},
		})
	}
	body, err := json.Marshal(map[string]any{
		"model": p.model,
		"messages": []any{
			map[string]any{"role": "system", "content": instruction},
			map[string]any{"role": "user", "content": content},
		},
	})
	if err != nil {
		return "", 0, fmt.Errorf("marshal chat request: %w", err)
	}
	return p.doChat(ctx, body)
}

func (p *openAIProvider) doChat(ctx context.Context, body []byte) (string, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.base+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return "", 0, fmt.Errorf("build chat request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+p.key)

	resp, err := p.client.Do(req)
	if err != nil {
		return "", 0, fmt.Errorf("call ai api: %w", err)
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", 0, fmt.Errorf("read ai response: %w", err)
	}
	var cr chatResp
	if err := json.Unmarshal(raw, &cr); err != nil {
		return "", 0, fmt.Errorf("parse ai response (http %d): %w", resp.StatusCode, err)
	}
	if cr.Error != nil {
		return "", 0, fmt.Errorf("ai api error (http %d): %s", resp.StatusCode, cr.Error.Message)
	}
	if len(cr.Choices) == 0 {
		return "", 0, fmt.Errorf("ai api returned no choices (http %d)", resp.StatusCode)
	}
	return cr.Choices[0].Message.Content, cr.Usage.TotalTokens, nil
}
