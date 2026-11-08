package ai

import "context"

const DefaultMaxOutputTokens = 8192
const AnthropicMaxOutputTokens = 16000

type outputLimitKey struct{}

// WithMaxOutputTokens is supplied by the composition root, never by task input.
func WithMaxOutputTokens(ctx context.Context, limit int) context.Context {
	if limit < 1 || limit > 65536 {
		limit = DefaultMaxOutputTokens
	}
	return context.WithValue(ctx, outputLimitKey{}, limit)
}

// MaxOutputTokens must be used by both the quote and the actual wire request.
func MaxOutputTokens(ctx context.Context, base string) int {
	if isAnthropicBase(base) {
		return AnthropicMaxOutputTokens
	}
	if limit, ok := ctx.Value(outputLimitKey{}).(int); ok {
		return limit
	}
	return DefaultMaxOutputTokens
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
