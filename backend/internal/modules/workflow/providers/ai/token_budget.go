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
	if fallback < 1 || fallback > 65536 {
		fallback = DefaultMaxOutputTokens
	}
	if isAnthropicBase(base) {
		fallback = AnthropicMaxOutputTokens
	}
	return OutputTokenSettings{MaxTokens: fallback, Parameter: "max_tokens"}
}

func OutputTokenParameters(base string) []string {
	if isAnthropicBase(base) {
		return []string{"max_tokens"}
	}
	return []string{"max_tokens", "max_completion_tokens"}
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

func openAIOutputTokens(ctx context.Context) (maxTokens, maxCompletionTokens int) {
	settings, ok := ctx.Value(outputLimitKey{}).(OutputTokenSettings)
	if !ok {
		return 0, 0
	}
	if settings.Parameter == "max_completion_tokens" {
		return 0, settings.MaxTokens
	}
	return settings.MaxTokens, 0
}

func anthropicOutputTokens(ctx context.Context) int {
	if settings, ok := ctx.Value(outputLimitKey{}).(OutputTokenSettings); ok {
		return settings.MaxTokens
	}
	return AnthropicMaxOutputTokens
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
