package ai

import (
	"backend/internal/pkg/meter"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTextProvidersPreserveActualTokenBreakdown(t *testing.T) {
	for _, tc := range []struct {
		name, usage                string
		anthropic                  bool
		wantIn, wantOut, wantTotal int
	}{
		{"openai", `{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120}`, false, 100, 20, 120},
		{"split without total", `{"prompt_tokens":100,"completion_tokens":20}`, false, 100, 20, 120},
		{"total only", `{"total_tokens":120}`, false, -1, -1, 120},
		{"zero", `{"prompt_tokens":0,"completion_tokens":0}`, false, 0, 0, 0},
		{"missing", `{}`, false, -1, -1, 0},
		{"anthropic", `{"input_tokens":100,"output_tokens":20}`, true, 100, 20, 120},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if tc.anthropic {
					fmt.Fprintf(w, `{"content":[{"type":"text","text":"ok"}],"usage":%s}`, tc.usage)
				} else {
					fmt.Fprintf(w, `{"choices":[{"message":{"content":"ok"}}],"usage":%s}`, tc.usage)
				}
			}))
			defer srv.Close()
			var p Provider = NewOpenAIProvider(srv.URL, "test", "model")
			if tc.anthropic {
				p = NewAnthropicProvider(srv.URL, "test", "model")
			}
			var usage meter.Usage
			calls := 0
			ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { usage = u; calls++; return nil })
			out, total, err := p.Generate(ctx, "", "test")
			if err != nil || out != "ok" || total != tc.wantTotal || calls != 1 {
				t.Fatal(out, total, calls, err)
			}
			for _, pair := range []struct {
				got  *int
				want int
			}{{usage.InputTokens, tc.wantIn}, {usage.OutputTokens, tc.wantOut}} {
				if pair.want < 0 {
					if pair.got != nil {
						t.Fatal("invented token count")
					}
				} else if pair.got == nil || *pair.got != pair.want {
					t.Fatal("lost token count", pair.got)
				}
			}
		})
	}
}
