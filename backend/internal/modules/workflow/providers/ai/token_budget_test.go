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
		for _, limit := range []int{0, 2048} {
			want := DefaultMaxOutputTokens
			if limit > 0 {
				want = limit
			}
			if anthropic {
				want = AnthropicMaxOutputTokens
			}
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				var payload struct {
					MaxTokens int `json:"max_tokens"`
				}
				if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || payload.MaxTokens != want {
					t.Errorf("wire cap=%d want=%d err=%v", payload.MaxTokens, want, err)
				}
				_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"ok"}}],"content":[{"type":"text","text":"ok"}]}`))
			}))
			ctx := context.Background()
			if limit > 0 {
				ctx = WithMaxOutputTokens(ctx, limit)
			}
			var p Provider = NewOpenAIProvider(server.URL, "test", "fixture")
			if anthropic {
				p = NewAnthropicProvider(server.URL, "test", "fixture")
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
	if MaxOutputTokens(ctx, "https://api.anthropic.com/v1") != 16000 || MaxOutputTokens(ctx, "https://api.deepseek.com/v1") != 2048 {
		t.Fatal("protocol budget mismatch")
	}
}
