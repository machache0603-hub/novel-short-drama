package imagetasks

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"
)

// Assert the actual HTTP body, including distinct source bytes and ordering.
// Counting image entries alone would miss sending the current output twice or
// replacing originals with previews.
func TestImageReferenceBytesReachTaskHTTPBody(t *testing.T) {
	var originals [][]byte
	for _, c := range []color.RGBA{{R: 255, A: 255}, {B: 255, A: 255}} {
		img := image.NewRGBA(image.Rect(0, 0, 3, 2))
		img.SetRGBA(0, 0, c)
		var out bytes.Buffer
		if err := png.Encode(&out, img); err != nil {
			t.Fatal(err)
		}
		originals = append(originals, out.Bytes())
	}
	for _, model := range Models() {
		for _, count := range []int{0, 1, 2} {
			t.Run(model+"/"+string(rune('0'+count)), func(t *testing.T) {
				g, err := New("https://images.example.com", "sk-reference-contract")
				if err != nil {
					t.Fatal(err)
				}
				g.interval = time.Millisecond
				posts, polls, downloads := 0, 0, 0
				g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
					if r.Header.Get("Authorization") != "Bearer sk-reference-contract" {
						t.Error("missing server-side authorization")
					}
					body := ""
					switch {
					case r.Method == "POST":
						posts++
						if r.URL.Path != "/api/v1/image-tasks" || r.Header.Get("Idempotency-Key") == "" {
							t.Error("wrong submission endpoint or missing idempotency")
						}
						var payload map[string]json.RawMessage
						if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
							t.Fatal(err)
						}
						var images []string
						imageJSON, present := payload["image"]
						if present != (count > 0) {
							t.Fatalf("image field presence %v for %d references", present, count)
						}
						if present {
							if err := json.Unmarshal(imageJSON, &images); err != nil {
								t.Fatalf("image must be a string array: %v", err)
							}
						}
						if len(images) != count {
							t.Fatalf("image count %d, want %d", len(images), count)
						}
						for i, value := range images {
							if !strings.HasPrefix(value, "data:image/png;base64,") {
								t.Fatal("reference is not an inline original image")
							}
							decoded, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(value, "data:image/png;base64,"))
							if err != nil || !bytes.Equal(decoded, originals[i]) {
								t.Fatalf("reference %d bytes or order changed", i)
							}
						}
						delete(payload, "image")
						var got map[string]any
						raw, _ := json.Marshal(payload)
						_ = json.Unmarshal(raw, &got)
						want := map[string]any{"model": model, "prompt": "保留参考图的主体", "size": "1024x1024", "n": float64(1), "response_format": "url"}
						if !reflect.DeepEqual(got, want) {
							t.Fatalf("unexpected fields: %v", got)
						}
						body = `{"task_id":"imgtask_refs","status":"queued"}`
					case r.URL.Path == "/api/v1/image-tasks/imgtask_refs":
						polls++
						body = `{"status":"succeeded","result":{"data":[{"url":"https://images.example.com/api/v1/image-tasks/imgtask_refs/files/0.png"}]}}`
					case r.URL.Path == "/api/v1/image-tasks/imgtask_refs/files/0.png":
						downloads++
						return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(originals[0]))}, nil
					default:
						t.Fatalf("unexpected request: %s %s", r.Method, r.URL.Path)
					}
					return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
				})}
				req := RequestDTO{Model: model, Prompt: "保留参考图的主体"}
				for i := 0; i < count; i++ {
					req.References = append(req.References, ReferenceDTO{Name: "原图.png", Mime: "image/jpeg", Data: originals[i]})
				}
				result, err := g.Generate(context.Background(), req)
				if err != nil || !bytes.Equal(result.Data, originals[0]) || posts != 1 || polls != 1 || downloads != 1 {
					t.Fatalf("submit/poll/download failed: err=%v posts=%d polls=%d downloads=%d", err, posts, polls, downloads)
				}
			})
		}
	}
}
