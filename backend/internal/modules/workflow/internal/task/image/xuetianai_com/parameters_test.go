package xuetianai

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

func TestXuetianQualityPreservesExistingWireContract(t *testing.T) {
	c := Capabilities("gpt-image-2")
	if !reflect.DeepEqual(c.Qualities, []string{"auto", "medium", "high"}) || len(c.AspectRatios) != 7 {
		t.Fatal("sync capabilities inherited async restrictions", c)
	}
	for quality, expected := range map[string]string{"": "", "auto": "", "standard": "standard", "medium": "standard", "hd": "hd", "high": "hd"} {
		t.Run(quality, func(t *testing.T) {
			g, _ := New("https://xuetianai.com", "test", "0.123456")
			g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
				var payload map[string]any
				if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
					t.Fatal(err)
				}
				actual, present := payload["quality"]
				if (expected == "" && present) || (expected != "" && actual != expected) || payload["size"] != "2880x2880" {
					t.Fatalf("sync payload changed for quality %q: %v", quality, payload)
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"data":[{"url":"https://cdn.example.com/result.png"}]}`))}, nil
			})}
			ctx := contract.WithImageDeliveryRecorder(context.Background(), func(contract.ImageDeliverySource) error { return nil })
			var receipt meter.Usage
			ctx = meter.WithObserver(ctx, func(u meter.Usage) error { receipt = u; return nil })
			out, err := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test", Quality: quality, Resolution: "4K"})
			if err != nil || out.Delivery == nil || receipt.ActualCost != "0.123456" {
				t.Fatal("quality changed generation or configured price", err, receipt)
			}
		})
	}
}

func TestXuetianUnsupportedParametersRejectBeforeNetwork(t *testing.T) {
	for _, req := range []RequestDTO{{Quality: "low"}, {Quality: "invalid"}, {AspectRatio: "4:5"}, {AspectRatio: "5:4"}, {AspectRatio: "21:9"}} {
		g, _ := New("https://xuetianai.com", "test", "0.1")
		g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
			t.Fatal("unsupported parameter reached sync provider")
			return nil, nil
		})}
		req.Model, req.Prompt = "gpt-image-2", "test"
		if _, err := g.Generate(context.Background(), req); err == nil {
			t.Fatal("unsupported parameter accepted", req)
		}
	}
}
