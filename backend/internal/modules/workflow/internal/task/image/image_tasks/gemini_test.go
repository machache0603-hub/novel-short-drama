package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/providerfail"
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

func TestAllDocumentedImageModelsPreserveAsyncContract(t *testing.T) {
	models := []string{"gpt-image-2", "b/gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst", "gemini-3.1-flash-image-preview", "gemini-3-pro-image-preview", "gemini-3.1-flash-image-preview-plus", "gemini-3-pro-image-preview-plus", "gemini-3.1-flash-lite-image"}
	var encoded bytes.Buffer
	_ = png.Encode(&encoded, image.NewRGBA(image.Rect(0, 0, 3, 3)))
	for _, model := range models {
		for _, withReferences := range []bool{false, true} {
			label := model + "/text"
			if withReferences {
				label = model + "/edit"
			}
			t.Run(label, func(t *testing.T) {
				resolution, size := "4K", "4096x2304"
				if directGPTImageModel(model) {
					size = "3840x2160"
				}
				if strings.Contains(model, "lite") {
					resolution, size = "1K", "1024x576"
				}
				g, _ := New("https://images.example.com/api/v1", "sk-test-secret")
				g.interval = time.Millisecond
				posts, polls, checkpoints, downloads := 0, 0, 0, 0
				g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
					if r.Header.Get("Authorization") != "Bearer sk-test-secret" {
						t.Fatal("missing provider auth")
					}
					response := ""
					switch {
					case r.Method == "POST":
						posts++
						var body map[string]any
						if json.NewDecoder(r.Body).Decode(&body) != nil || body["model"] != model || body["size"] != size || body["n"] != float64(1) || body["response_format"] != "url" || r.Header.Get("Idempotency-Key") == "" {
							t.Fatal("wrong async submission", body)
						}
						if _, hasQuality := body["quality"]; hasQuality == strings.HasPrefix(model, "gemini-") {
							t.Fatal("unsupported quality forwarded or GPT quality lost", body)
						}
						refs, hasRefs := body["image"]
						if withReferences != hasRefs {
							t.Fatal("edit/text routing changed")
						}
						if withReferences && len(refs.([]any)) != 2 {
							t.Fatal("multi-image references were lost")
						}
						response = `{"task_id":"imgtask_new","status":"queued"}`
					case strings.Contains(r.URL.Path, "/files/"):
						downloads++
						if checkpoints != 1 {
							t.Fatal("download attempted before durable checkpoint")
						}
						return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(encoded.Bytes()))}, nil
					default:
						polls++
						response = `{"status":"succeeded","billing":{"status":"settled","customer_cost":0.04},"result":{"data":[{"url":"https://images.example.com/api/v1/image-tasks/imgtask_new/files/0.png"}]}}`
					}
					return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(response))}, nil
				})}
				var source contract.ImageDeliverySource
				var submission contract.ImageTaskSubmission
				settled := false
				ctx := contract.WithImageTaskRecorder(context.Background(), func(s contract.ImageTaskSubmission) error { submission = s; return nil })
				ctx = contract.WithImageDeliveryRecorder(ctx, func(s contract.ImageDeliverySource) error {
					if !settled {
						t.Fatal("delivery handed off before successful usage was persisted")
					}
					checkpoints++
					source = s
					return nil
				})
				ctx = meter.WithObserver(ctx, func(u meter.Usage) error {
					if u.Status == "succeeded" {
						if submission.TaskID != "imgtask_new" {
							t.Fatal("billing completed before durable task checkpoint")
						}
						settled = true
					}
					return nil
				})
				req := RequestDTO{Model: model, Prompt: "生成商品图", AspectRatio: "16:9", Resolution: resolution, Quality: "standard"}
				if withReferences {
					req.References = []ReferenceDTO{{Data: encoded.Bytes()}, {Data: encoded.Bytes()}}
				}
				out, err := g.Generate(ctx, req)
				if err != nil || out.Delivery == nil || posts != 1 || polls != 1 || checkpoints != 1 || downloads != 0 {
					t.Fatal("async durable delivery mismatch", err, posts, polls, checkpoints, downloads)
				}
				out, err = g.Download(ctx, source)
				if err != nil || out.Mime != "image/png" || downloads != 1 || posts != 1 {
					t.Fatal("could not download same result", err)
				}
			})
		}
	}
}

func TestImageModelRestrictionsRejectBeforeNetwork(t *testing.T) {
	for _, req := range []RequestDTO{
		{Model: "gemini-3.1-flash-lite-image", Resolution: "2K"},
		{Model: "gemini-3.1-flash-lite-image", Resolution: "4K"},
		{Model: "gemini-unlisted-image", Resolution: "1K"},
		{Model: "Gemini-3-pro-image-preview", Resolution: "1K"},
		{Model: "gemini-3-pro-image-preview", References: make([]ReferenceDTO, 15)},
	} {
		g, _ := New("https://images.example.com", "secret")
		g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
			t.Fatal("invalid request reached upstream")
			return nil, nil
		})}
		req.Prompt = "test"
		if _, err := g.Generate(context.Background(), req); err == nil {
			t.Fatal("unsupported model or parameters accepted", req.Model, req.Resolution)
		}
	}
}

func TestImageFailureReasonPreservedWithoutSecrets(t *testing.T) {
	for _, status := range []int{200, 403, 503} {
		g, _ := New("https://images.example.com", "secret-key")
		g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(`{"task_id":"imgtask_bad","status":"failed","error":{"code":"model_permission_denied","message":"模型分组未授权 secret-key https://cdn.example.com/a?token=private Bearer other-secret"}}`))}, nil
		})}
		var err error
		if status == 200 {
			_, err = g.Generate(context.Background(), RequestDTO{Model: "gemini-3-pro-image-preview", Prompt: "test"})
		} else {
			// Test one response's redaction/classification. Generate now retries
			// transient submissions with the same idempotency key and body.
			_, err = g.request(context.Background(), http.MethodPost, "/api/v1/image-tasks", []byte(`{}`), "original-key")
		}
		if err == nil || !strings.Contains(err.Error(), "model_permission_denied") || !strings.Contains(err.Error(), "模型分组未授权") || strings.Contains(err.Error(), "secret") || strings.Contains(err.Error(), "token=private") {
			t.Fatal("missing useful failure or leaked secret", err)
		}
		_, retry := providerfail.Classify(err)
		if retry != (status == 403) {
			t.Fatal("unsafe retry policy changed", status, retry)
		}
	}
}
