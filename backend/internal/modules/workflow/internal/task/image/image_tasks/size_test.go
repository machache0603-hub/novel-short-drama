package imagetasks

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
)

func TestDirectGPTImageSizesRespectUpstreamLimitsAndBillingTier(t *testing.T) {
	for _, model := range []string{"gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"} {
		for _, ratio := range Capabilities(model).AspectRatios {
			for resolution, tier := range map[string][2]int{"1K": {0, 1024}, "2K": {1024, 2048}, "4K": {2048, 4096}} {
				size, err := ImageSizeForModel(model, ratio, resolution)
				if allowed := slices.Contains(Capabilities(model).AspectRatiosByResolution[resolution], ratio); allowed != (err == nil) {
					t.Fatalf("advertised combination disagrees with driver: %s %s %s", model, resolution, ratio)
				}
				unsupported := resolution == "1K" && (ratio == "16:9" || ratio == "9:16" || ratio == "21:9")
				if unsupported {
					if err == nil || !strings.Contains(err.Error(), "2K") {
						t.Fatalf("impossible 1K shape must be rejected without changing billing tier: %s %s %s %v", model, ratio, size, err)
					}
					continue
				}
				var w, h, rw, rh int
				_, _ = fmt.Sscanf(size, "%dx%d", &w, &h)
				_, _ = fmt.Sscanf(ratio, "%d:%d", &rw, &rh)
				if err != nil || w%16 != 0 || h%16 != 0 || w > 3840 || h > 3840 || w*h < 655360 || w*h > 8294400 || w*rh != h*rw || max(w, h) <= tier[0] || max(w, h) > tier[1] {
					t.Fatalf("illegal size or changed ratio/tier: %s %s %s => %s (%v)", model, ratio, resolution, size, err)
				}
			}
		}
	}
	for _, test := range []struct{ ratio, resolution, size string }{
		{"16:9", "4K", "3840x2160"}, {"9:16", "4K", "2160x3840"}, {"1:1", "4K", "2880x2880"},
		{"3:2", "1K", "1008x672"}, {"4:3", "1K", "1024x768"}, {"4:5", "1K", "768x960"},
	} {
		if size, err := ImageSizeForModel("gpt-image-2", test.ratio, test.resolution); err != nil || size != test.size {
			t.Fatal(test, size, err)
		}
	}
}

func TestImpossibleGPTSizeRejectedBeforeSubmission(t *testing.T) {
	for _, model := range []string{"gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"} {
		for _, ratio := range []string{"16:9", "9:16", "21:9"} {
			g, _ := New("https://images.example.com", "test")
			g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
				t.Fatal("impossible 1K request reached paid upstream")
				return nil, nil
			})}
			r := RequestDTO{Model: model, Prompt: "test", AspectRatio: ratio, Resolution: "1K"}
			if err := ValidateParams(r); err == nil {
				t.Fatal("queue preflight accepted impossible size", model, ratio)
			}
			if _, err := g.Generate(context.Background(), r); err == nil {
				t.Fatal("driver accepted impossible size", model, ratio)
			}
		}
	}
}

func TestTranslatedImageModelsKeepTheirDocumentedSizeContract(t *testing.T) {
	for _, model := range []string{"b/gpt-image-2", "gemini-3.1-flash-image-preview", "gemini-3-pro-image-preview", "gemini-3.1-flash-image-preview-plus", "gemini-3-pro-image-preview-plus", "gemini-3.1-flash-lite-image"} {
		for _, resolution := range Capabilities(model).Resolutions {
			for _, ratio := range Capabilities(model).AspectRatios {
				want, err := ImageSize(ratio, resolution)
				got, actualErr := ImageSizeForModel(model, ratio, resolution)
				if err != nil || actualErr != nil || got != want {
					t.Fatal("GPT pixel restrictions leaked to a translated adapter", model, ratio, resolution, want, got, actualErr)
				}
			}
		}
	}
}
