package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

func TestImageTasksQualityWireValuesAndDefaults(t *testing.T) {
	for _, model := range []string{"gpt-image-2", "b/gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst", "gemini-3-pro-image-preview"} {
		for quality, expected := range map[string]string{"": "", "auto": "", "low": "low", "medium": "medium", "high": "high", "xhigh": "xhigh", "max": "max", "standard": "medium", "hd": "high"} {
			t.Run(model+"/"+quality, func(t *testing.T) {
				expectedSize := "1638x2048"
				if directGPTImageModel(model) {
					expectedSize = "1600x2000"
				}
				if strings.HasPrefix(model, "gemini-") {
					expected = ""
				}
				g, _ := New("https://images.example.com", "test")
				calls := 0
				g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
					calls++
					var payload map[string]any
					if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
						t.Fatal(err)
					}
					actual, present := payload["quality"]
					if (expected == "" && present) || (expected != "" && actual != expected) || payload["size"] != expectedSize {
						t.Fatalf("quality=%q payload=%v", quality, payload)
					}
					return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"task_id":"imgtask_quality","status":"succeeded","result":{"data":[{"url":"https://images.example.com/api/v1/image-tasks/imgtask_quality/files/0.png"}]}}`))}, nil
				})}
				ctx := contract.WithImageDeliveryRecorder(context.Background(), func(contract.ImageDeliverySource) error { return nil })
				out, err := g.Generate(ctx, RequestDTO{Model: model, Prompt: "test", Quality: quality, AspectRatio: "4:5", Resolution: "2K"})
				if err != nil || out.Delivery == nil || calls != 1 {
					t.Fatal("quality submission failed", err, calls)
				}
			})
		}
	}
}

func TestImageTasksQualityRejectionBeforeNetwork(t *testing.T) {
	for _, model := range []string{"gpt-image-2", "b/gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst", "gemini-3-pro-image-preview"} {
		g, _ := New("https://images.example.com", "test")
		g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
			t.Fatal("invalid quality reached upstream")
			return nil, nil
		})}
		if _, err := g.Generate(context.Background(), RequestDTO{Model: model, Prompt: "test", Quality: "unsupported"}); err == nil {
			t.Fatal("invalid quality accepted", model)
		}
	}
}

func TestImageTasksExpandedRatiosStayWithinSelectedBillingTier(t *testing.T) {
	c := Capabilities("gpt-image-2")
	if !reflect.DeepEqual(c.Qualities, []string{"auto", "low", "medium", "high", "xhigh", "max"}) || c.DefaultQuality != "auto" || len(c.AspectRatios) != 10 {
		t.Fatal("wrong published choices", c)
	}
	for _, ratio := range c.AspectRatios {
		for resolution, edge := range map[string]int{"1K": 1024, "2K": 2048, "4K": 4096} {
			size, err := ImageSize(ratio, resolution)
			var w, h, rw, rh int
			_, _ = fmt.Sscanf(size, "%dx%d", &w, &h)
			_, _ = fmt.Sscanf(ratio, "%d:%d", &rw, &rh)
			if err != nil || max(w, h) != edge || w <= 0 || h <= 0 || abs(w*rh-h*rw) >= max(rw, rh) {
				t.Fatal("ratio or billing tier changed", ratio, resolution, size, err)
			}
		}
	}
}

func abs(value int) int {
	if value < 0 {
		return -value
	}
	return value
}
