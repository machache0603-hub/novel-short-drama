package ai

import (
	"backend/internal/pkg/meter"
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

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/providerfail"
)

// Provider 第三方 AI 的最小抽象:输入指令与上游文本,返回输出与消耗 token 数。
type Provider interface {
	Name() string
	Generate(ctx context.Context, instruction, input string) (output string, tokens int, err error)
}

// ImageInput 一张随任务下发的图片附件;name 随请求以文本标签下发,
// 提示词里可用【图片附件·名称】指代具体某张图。
type ImageInput struct {
	Name string
	Mime string
	Data []byte
}

// VisionCapable 支持图片输入的执行器(OpenAI 兼容与 Claude 原生实现均支持);
// 不实现该接口的执行器(如内置模拟)在运行时忽略图片并记日志。
type VisionCapable interface {
	GenerateWithImages(ctx context.Context, instruction, input string, images []ImageInput) (string, int, error)
}

// NewHTTPProvider 按接口地址选择协议:Anthropic(Claude)走原生 Messages API,
// 其余(DeepSeek / Kimi / 通义 / OpenAI 等)走 OpenAI 兼容的 chat/completions。
func NewHTTPProvider(apiBase, apiKey, model string) Provider {
	if isAnthropicBase(apiBase) {
		return NewAnthropicProvider(apiBase, apiKey, model)
	}
	return NewOpenAIProvider(apiBase, apiKey, model)
}

// NewUserHTTPProvider 用于用户自行填写的接口地址：每次拨号都重新校验解析结果，
// 并直接连接已校验的公网 IP，阻断 DNS 重绑定和访问云元数据/内网地址。
func NewUserHTTPProvider(apiBase, apiKey, model string) Provider {
	if isAnthropicBase(apiBase) {
		p := NewAnthropicProvider(apiBase, apiKey, model)
		p.client = publicOnlyHTTPClient(300 * time.Second)
		return p
	}
	p := NewOpenAIProvider(apiBase, apiKey, model).(*OpenAIProvider)
	p.client = publicOnlyHTTPClient(120 * time.Second)
	return p
}

func publicOnlyHTTPClient(timeout time.Duration) *http.Client {
	return publicOnlyClientWithLookup(timeout, net.DefaultResolver.LookupIPAddr)
}

func publicOnlyClientWithLookup(timeout time.Duration, lookup func(context.Context, string) ([]net.IPAddr, error)) *http.Client {
	transport := &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil {
				return nil, fmt.Errorf("invalid ai endpoint: %w", err)
			}
			ips, err := lookup(ctx, host)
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
				req.URL.User != nil || !strings.EqualFold(req.URL.Host, via[0].URL.Host) {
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

// NewOpenAIProvider 创建 OpenAI 兼容接口的执行器(DeepSeek / Qwen 等通用)。
func NewOpenAIProvider(apiBase, apiKey, model string) Provider {
	return &OpenAIProvider{
		base:   strings.TrimRight(apiBase, "/"),
		key:    apiKey,
		model:  model,
		client: &http.Client{Timeout: 120 * time.Second},
	}
}

/* ---------- 内置模拟(无 API Key 时) ---------- */

type MockProvider struct{}

func (MockProvider) Name() string { return "内置模拟" }

func (MockProvider) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	// 模拟 0.8~1.8 秒的处理耗时,可被停止操作打断
	d := time.Duration(800+rand.Intn(1000)) * time.Millisecond
	select {
	case <-ctx.Done():
		return "", 0, ctx.Err()
	case <-time.After(d):
	}
	instr, prompt := contract.SplitInstruction(instruction)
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

type OpenAIProvider struct {
	base   string
	key    string
	model  string
	client *http.Client
}

func (p *OpenAIProvider) Name() string { return p.model }

type chatReq struct {
	Model               string    `json:"model"`
	MaxTokens           int       `json:"max_tokens,omitempty"`
	MaxCompletionTokens int       `json:"max_completion_tokens,omitempty"`
	Messages            []chatMsg `json:"messages"`
}

type chatMsg struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type chatResp struct {
	Choices []struct {
		Message chatMsg `json:"message"`
	} `json:"choices"`
	Usage meter.TokenUsage `json:"usage"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

/* ---------- Anthropic 原生 Messages API(Claude 系列) ---------- */

// AnthropicProvider Claude 的原生接口:POST /v1/messages,
// 鉴权用 x-api-key 头 + anthropic-version,与 OpenAI 格式不兼容,需单独实现。
type AnthropicProvider struct {
	base   string
	key    string
	model  string
	client *http.Client
}

func NewAnthropicProvider(apiBase, apiKey, model string) *AnthropicProvider {
	base := strings.TrimRight(strings.TrimSpace(apiBase), "/")
	base = strings.TrimSuffix(base, "/v1") // 容忍误填成 https://api.anthropic.com/v1
	return &AnthropicProvider{
		base:   base,
		key:    apiKey,
		model:  model,
		client: &http.Client{Timeout: 300 * time.Second}, // Claude 长任务单次请求可能较久
	}
}

func (p *AnthropicProvider) Name() string { return p.model }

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
		InputTokens  *int `json:"input_tokens"`
		OutputTokens *int `json:"output_tokens"`
	} `json:"usage"`
	Error *struct {
		Type    string `json:"type"`
		Message string `json:"message"`
	} `json:"error"`
}

func (p *AnthropicProvider) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	if strings.TrimSpace(input) == "" {
		input = "请按系统指令执行。" // Messages API 不接受空的用户消息
	}
	body, err := json.Marshal(anthropicReq{
		Model:     p.model,
		MaxTokens: anthropicOutputTokens(ctx),
		System:    instruction,
		Messages:  []anthropicMsg{{Role: "user", Content: input}},
	})
	if err != nil {
		return "", 0, fmt.Errorf("marshal anthropic request: %w", err)
	}
	return p.doMessages(ctx, body)
}

// GenerateWithImages 多模态输入:图片以 base64 内容块随用户消息发送(Claude 原生格式)。
func (p *AnthropicProvider) GenerateWithImages(ctx context.Context, instruction, input string, images []ImageInput) (string, int, error) {
	if strings.TrimSpace(input) == "" {
		input = "请按系统指令执行。"
	}
	content := make([]any, 0, len(images)*2+1)
	for _, img := range images {
		if img.Name != "" {
			content = append(content, map[string]any{"type": "text", "text": "【图片附件·" + img.Name + "】"})
		}
		content = append(content, map[string]any{
			"type": "image",
			"source": map[string]any{
				"type":       "base64",
				"media_type": img.Mime,
				"data":       base64.StdEncoding.EncodeToString(img.Data),
			},
		})
	}
	content = append(content, map[string]any{"type": "text", "text": input})
	body, err := json.Marshal(map[string]any{
		"model":      p.model,
		"max_tokens": anthropicOutputTokens(ctx),
		"system":     instruction,
		"messages":   []any{map[string]any{"role": "user", "content": content}},
	})
	if err != nil {
		return "", 0, fmt.Errorf("marshal anthropic request: %w", err)
	}
	return p.doMessages(ctx, body)
}

func (p *AnthropicProvider) doMessages(ctx context.Context, body []byte) (string, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.base+"/v1/messages", bytes.NewReader(body))
	if err != nil {
		return "", 0, fmt.Errorf("build anthropic request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-key", p.key)
	req.Header.Set("anthropic-version", "2023-06-01")

	resp, err := p.client.Do(req)
	if err != nil {
		return "", 0, providerfail.Network(err, true)
	}
	defer resp.Body.Close()
	if err := textHTTPStatus(ctx, resp.StatusCode); err != nil {
		return "", 0, err
	}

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
	tokens := 0
	usage := meter.TokenUsage{Input: ar.Usage.InputTokens, Output: ar.Usage.OutputTokens}
	if ar.Usage.InputTokens != nil && ar.Usage.OutputTokens != nil {
		tokens = *ar.Usage.InputTokens + *ar.Usage.OutputTokens
		usage.Total = &tokens
	}
	if err := meter.Report(ctx, "", "succeeded", meter.Billing{}, usage); err != nil {
		return "", 0, err
	}
	return b.String(), tokens, nil
}

func (p *OpenAIProvider) Generate(ctx context.Context, instruction, input string) (string, int, error) {
	maxTokens, maxCompletionTokens := openAIOutputTokens(ctx)
	body, err := json.Marshal(chatReq{
		Model:               p.model,
		MaxTokens:           maxTokens,
		MaxCompletionTokens: maxCompletionTokens,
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
func (p *OpenAIProvider) GenerateWithImages(ctx context.Context, instruction, input string, images []ImageInput) (string, int, error) {
	content := []any{map[string]any{"type": "text", "text": input}}
	for _, img := range images {
		if img.Name != "" {
			content = append(content, map[string]any{"type": "text", "text": "【图片附件·" + img.Name + "】"})
		}
		content = append(content, map[string]any{
			"type": "image_url",
			"image_url": map[string]any{
				"url": "data:" + img.Mime + ";base64," + base64.StdEncoding.EncodeToString(img.Data),
			},
		})
	}
	payload := map[string]any{
		"model": p.model,
		"messages": []any{
			map[string]any{"role": "system", "content": instruction},
			map[string]any{"role": "user", "content": content},
		},
	}
	maxTokens, maxCompletionTokens := openAIOutputTokens(ctx)
	if maxTokens > 0 {
		payload["max_tokens"] = maxTokens
	}
	if maxCompletionTokens > 0 {
		payload["max_completion_tokens"] = maxCompletionTokens
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return "", 0, fmt.Errorf("marshal chat request: %w", err)
	}
	return p.doChat(ctx, body)
}

func (p *OpenAIProvider) doChat(ctx context.Context, body []byte) (string, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.base+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return "", 0, fmt.Errorf("build chat request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+p.key)

	resp, err := p.client.Do(req)
	if err != nil {
		return "", 0, providerfail.Network(err, true)
	}
	defer resp.Body.Close()
	if err := textHTTPStatus(ctx, resp.StatusCode); err != nil {
		return "", 0, err
	}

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
	tokens := 0
	if cr.Usage.Total != nil {
		tokens = *cr.Usage.Total
	} else if input, output := cr.Usage.Counts(); input != nil && output != nil {
		tokens = *input + *output
		cr.Usage.Total = &tokens
	}
	if err := meter.Report(ctx, "", "succeeded", meter.Billing{}, cr.Usage); err != nil {
		return "", 0, err
	}
	return cr.Choices[0].Message.Content, tokens, nil
}

// IsPublicIP reports whether an address is safe for an outbound model endpoint.
func IsPublicIP(ip net.IP) bool { return isPublicAIIP(ip) }

func textHTTPStatus(ctx context.Context, status int) error {
	if status >= 200 && status < 300 {
		return nil
	}
	switch status {
	case 400, 401, 403, 404, 405, 413, 415, 422, 429:
		if err := meter.Report(ctx, "", "failed", meter.Billing{Status: "not_billed"}, meter.TokenUsage{}); err != nil {
			return err
		}
	}
	// Kept only in private diagnostics; public responses use site-owned errors.
	return providerfail.HTTP(status, true)
}

// BaseURL exposes the normalized provider origin for concurrency grouping.
func (p *OpenAIProvider) BaseURL() string    { return p.base }
func (p *AnthropicProvider) BaseURL() string { return p.base }

// PublicOnlyHTTPClient creates the SSRF-hardened client used by user models.
func PublicOnlyHTTPClient(timeout time.Duration) *http.Client { return publicOnlyHTTPClient(timeout) }
