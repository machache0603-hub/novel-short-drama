package imagetasks

import (
	"backend/internal/pkg/meter"
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type testTransport func(*http.Request) (*http.Response, error)

func (f testTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestImageTasksSubmitPollDownload(t *testing.T) {
	for _, model := range []string{"gpt-image-2", "b/gpt-image-2"} {
		t.Run(model, func(t *testing.T) {
			var pngBytes bytes.Buffer
			_ = png.Encode(&pngBytes, image.NewRGBA(image.Rect(0, 0, 4, 4)))
			g, err := New("https://images.example.com/api/v1", "private-key")
			if err != nil {
				t.Fatal(err)
			}
			g.interval = time.Millisecond
			calls := 0
			g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Header.Get("Authorization") != "Bearer private-key" {
					t.Fatal("missing auth")
				}
				body := ""
				switch calls {
				case 1:
					if r.Method != "POST" || r.URL.Path != "/api/v1/image-tasks" || r.Header.Get("Idempotency-Key") == "" {
						t.Fatal("submission contract")
					}
					var p map[string]any
					_ = json.NewDecoder(r.Body).Decode(&p)
					if p["model"] != model || p["n"] != float64(1) || p["size"] != "2048x1152" || len(p["image"].([]any)) != 2 {
						t.Fatalf("payload mismatch")
					}
					body = `{"task_id":"imgtask_1","status":"queued"}`
				case 2:
					body = `{"status":"running"}`
				case 3:
					body = `{"status":"succeeded","result":{"data":[{"url":"https://images.example.com/api/v1/image-tasks/imgtask_1/files/0.png"}]}}`
				case 4:
					return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(pngBytes.Bytes()))}, nil
				default:
					t.Fatal("unexpected request")
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
			})}
			result, err := g.Generate(context.Background(), RequestDTO{Model: model, Prompt: "两图融合", AspectRatio: "16:9", Resolution: "2K", References: []ReferenceDTO{{Data: pngBytes.Bytes()}, {Data: pngBytes.Bytes()}}})
			if err != nil || result.Mime != "image/png" || calls != 4 {
				t.Fatalf("result %s error %v calls %d", result.Mime, err, calls)
			}
		})
	}
}

func TestImageTaskRefusesCredentialLeakAndTerminalErrors(t *testing.T) {
	for _, state := range []string{"failed", "expired", "succeeded_storage_failed", "succeeded"} {
		t.Run(state, func(t *testing.T) {
			g, _ := New("https://images.example.com", "secret")
			calls := 0
			g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"task_id":"task_1","status":"` + state + `","result":{"data":[{"url":"https://attacker.example.com/file.png"}]}}`))}, nil
			})}
			_, err := g.Generate(context.Background(), RequestDTO{Model: "gpt-image-2", Prompt: "test"})
			if err == nil || calls != 1 {
				t.Fatal("must stop without third-party request")
			}
		})
	}
}
func TestImageSizesMatchBillingTier(t *testing.T) {
	for ratio, want := range map[string]string{"1:1": "1024x1024", "16:9": "1024x576", "9:16": "576x1024", "3:2": "1024x682"} {
		got, err := ImageSize(ratio, "1K")
		if err != nil || got != want {
			t.Fatalf("%s %s %v", ratio, got, err)
		}
	}
	if _, err := ImageSize("invalid", "1K"); err == nil {
		t.Fatal("invalid ratio")
	}
	if _, err := New("http://127.0.0.1", "key"); err == nil {
		t.Fatal("unsafe origin")
	}
}

func TestSettledCostReportedBeforeMissingImageError(t *testing.T) {
	g, _ := New("https://images.example.com", "secret")
	g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"task_id":"imgtask_paid","status":"succeeded","billing":{"status":"settled","customer_cost":0.04},"usage":{"total_tokens":321},"result":{"data":[]}}`))}, nil
	})}
	var receipt meter.Usage
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipt = u; return nil })
	_, err := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test"})
	if err == nil || !receipt.Settled || receipt.ActualCost != "0.04" || receipt.Tokens == nil || *receipt.Tokens != 321 {
		t.Fatal(receipt, err)
	}
}

func TestImageTasksRejectExcessReferencesBeforeSubmission(t *testing.T) {
	g, _ := New("https://images.example.com", "secret")
	g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) { t.Fatal("must reject before sending"); return nil, nil })}
	_, err := g.Generate(context.Background(), RequestDTO{Model: "b/gpt-image-2", Prompt: "test", References: make([]ReferenceDTO, 15)})
	if err == nil || !strings.Contains(err.Error(), "14") {
		t.Fatalf("expected reference limit: %v", err)
	}
}
