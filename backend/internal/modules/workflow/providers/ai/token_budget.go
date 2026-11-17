package ai

import "context"

const DefaultMaxOutputTokens = 8192
const AnthropicMaxOutputTokens = 16000

type outputLimitKey struct{}

type OutputTokenSettings struct {
	MaxTokens int
	Parameter string
}

// DefaultOutputTokenSettings follows the same protocol selection as NewHTTPProvider.
func DefaultOutputTokenSettings(base string, fallback int) OutputTokenSettings {
	return DefaultOutputTokenSettingsFor(ResolveProtocol(Endpoint{Base: base}), fallback)
}

// DefaultOutputTokenSettingsFor 按实际协议给出默认输出上限：Messages 未单独设置时保持 16000。
func DefaultOutputTokenSettingsFor(protocol Protocol, fallback int) OutputTokenSettings {
	if fallback < 1 || fallback > 65536 {
		fallback = DefaultMaxOutputTokens
	}
	if protocol == ProtocolMessages {
		fallback = AnthropicMaxOutputTokens
	}
	return OutputTokenSettings{MaxTokens: fallback, Parameter: "max_tokens"}
}

func OutputTokenParameters(base string) []string {
	return OutputTokenParametersFor(ResolveProtocol(Endpoint{Base: base}))
}

// OutputTokenParametersFor：Chat Completions 可选 max_tokens 或 max_completion_tokens；
// Messages 只有 max_tokens；Responses 固定发送 max_output_tokens（配置中记为 max_tokens）。
func OutputTokenParametersFor(protocol Protocol) []string {
	if protocol == ProtocolChatCompletions {
		return []string{"max_tokens", "max_completion_tokens"}
	}
	return []string{"max_tokens"}
}

// WithMaxOutputTokens is supplied by platform billing, never by task input.
func WithMaxOutputTokens(ctx context.Context, limit int) context.Context {
	return WithOutputTokenSettings(ctx, DefaultOutputTokenSettings("", limit))
}

// WithOutputTokenSettings carries an already-validated administrator snapshot.
// A context without these settings must not change a user's OpenAI-compatible request.
func WithOutputTokenSettings(ctx context.Context, settings OutputTokenSettings) context.Context {
	return context.WithValue(ctx, outputLimitKey{}, settings)
}

// MaxOutputTokens must be used by both the quote and the actual wire request.
func MaxOutputTokens(ctx context.Context, base string) int {
	if settings, ok := ctx.Value(outputLimitKey{}).(OutputTokenSettings); ok {
		return settings.MaxTokens
	}
	return DefaultOutputTokenSettings(base, 0).MaxTokens
}

// InputTokenBudget uses UTF-8 bytes (not runes / guessed average ratios), adds
// message framing and the fallback empty prompt, and budgets 32768 tokens per
// image plus its label. This is a conservative site budget, not a tokenizer for
// every upstream model. Receipts exceeding the quote require reconciliation.
func InputTokenBudget(instruction, input string, images []ImageInput) int {
	count := len(instruction) + len(input) + 1024
	for _, img := range images {
		count += 32768 + len(img.Name) + 64
	}
	return count
}
