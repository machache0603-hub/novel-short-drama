package ai

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestTextAndVisionWireOutputLimits(t *testing.T) {
	for _, anthropic := range []bool{false, true} {
		for _, config := range []OutputTokenSettings{{}, {MaxTokens: 2048, Parameter: "max_tokens"}, {MaxTokens: 512, Parameter: "max_completion_tokens"}} {
			if anthropic && config.Parameter == "max_completion_tokens" {
				continue // rejected by the platform configuration before dispatch
			}
			want := config.MaxTokens
			parameter := config.Parameter
			if anthropic && want == 0 {
				want = AnthropicMaxOutputTokens
				parameter = "max_tokens"
			}
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				var payload map[string]any
				if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
					t.Error(err)
				}
				for _, name := range []string{"max_tokens", "max_completion_tokens"} {
					value, exists := payload[name]
					if name == parameter && want > 0 {
						if value != float64(want) {
							t.Errorf("%s=%v want=%d", name, value, want)
						}
					} else if exists {
						t.Errorf("unexpected output parameter %s=%v", name, value)
					}
				}
				_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"ok"}}],"content":[{"type":"text","text":"ok"}]}`))
			}))
			ctx := context.Background()
			if config.MaxTokens > 0 {
				ctx = WithOutputTokenSettings(ctx, config)
			}
			var p Provider = NewOpenAIProvider(server.URL, "test", "fixture")
			if anthropic {
				p = NewAnthropicProvider(server.URL, "test", "fixture")
			} else if config.MaxTokens == 0 {
				p = NewUserHTTPProvider(server.URL, "test", "user-fixture")
				// Only replace the transport to exercise serialization against a local
				// fixture; SSRF dialing restrictions have separate regression tests.
				p.(*OpenAIProvider).client = server.Client()
			}
			if _, _, err := p.Generate(ctx, "system", "input"); err != nil {
				t.Error(err)
			}
			if _, _, err := p.(VisionCapable).GenerateWithImages(ctx, "system", "input", []ImageInput{{Name: "scene", Mime: "image/png", Data: []byte("fixture")}}); err != nil {
				t.Error(err)
			}
			server.Close()
			if calls.Load() != 2 {
				t.Fatal(calls.Load())
			}
		}
	}
}

func TestInputBudgetIncludesUTF8InstructionsAndImageLabels(t *testing.T) {
	base := InputTokenBudget("系统", "正文", nil)
	if base < len("系统正文")+1024 {
		t.Fatal(base)
	}
	images := []ImageInput{{Name: "人物 reference"}, {Name: "场景"}}
	if got := InputTokenBudget("系统", "正文", images); got < base+65536+len(images[0].Name)+len(images[1].Name) {
		t.Fatal(got)
	}
	ctx := WithMaxOutputTokens(context.Background(), 2048)
	if MaxOutputTokens(context.Background(), "https://api.anthropic.com/v1") != 16000 || MaxOutputTokens(ctx, "https://api.deepseek.com/v1") != 2048 || MaxOutputTokens(ctx, "https://api.anthropic.com/v1") != 2048 {
		t.Fatal("protocol budget mismatch")
	}
}
