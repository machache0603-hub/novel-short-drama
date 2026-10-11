package xuetianai

import (
	"backend/internal/pkg/meter"
	"backend/internal/pkg/providerfail"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	stdimage "image"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type testTransport func(*http.Request) (*http.Response, error)

func (f testTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func xuetianPNG(t *testing.T) []byte {
	t.Helper()
	var b bytes.Buffer
	if e := png.Encode(&b, stdimage.NewRGBA(stdimage.Rect(0, 0, 4, 4))); e != nil {
		t.Fatal(e)
	}
	return b.Bytes()
}
func TestXuetianGenerateEditAndDownload(t *testing.T) {
	for _, edit := range []bool{false, true} {
		for _, inline := range []bool{false, true} {
			t.Run(fmt.Sprintf("edit=%v inline=%v", edit, inline), func(t *testing.T) {
				g, e := New("https://xuetianai.com/v1/", "secret", "0.030001")
				if e != nil {
					t.Fatal(e)
				}
				if g.client.Timeout != 630*time.Second || g.client.Transport.(*http.Transport).ResponseHeaderTimeout != 630*time.Second || g.download.Timeout != 630*time.Second {
					t.Fatal("short read timeout")
				}
				pngData := xuetianPNG(t)
				calls, downloads := 0, 0
				g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
					calls++
					var body map[string]any
					_ = json.NewDecoder(r.Body).Decode(&body)
					path := "/v1/images/generations"
					if edit {
						path = "/v1/images/edits"
						refs := body["image"].([]any)
						if len(refs) != 2 || !strings.HasPrefix(refs[0].(string), "data:image/png;base64,") {
							t.Fatal(body)
						}
					} else if _, ok := body["image"]; ok {
						t.Fatal("unexpected refs")
					}
					if r.Method != "POST" || r.URL.Path != path || r.Header.Get("Authorization") != "Bearer secret" || body["n"] != float64(1) || body["model"] != "gpt-image-2" || body["size"] != "2880x2880" {
						t.Fatal("invalid submission")
					}
					if _, ok := body["style"]; ok {
						t.Fatal("unsupported style must not be sent")
					}
					item := map[string]string{"url": "https://tianxuansha.com/__canary_media/result.png"}
					if inline {
						item = map[string]string{"b64_json": base64.StdEncoding.EncodeToString(pngData)}
					}
					raw, _ := json.Marshal(map[string]any{"data": []any{item, map[string]string{"url": "https://unused.example.com/second.png"}}})
					return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(raw))}, nil
				})}
				g.download = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
					downloads++
					if r.Method != "GET" || r.Header.Get("Authorization") != "" || r.URL.Host != "tianxuansha.com" {
						t.Fatal("credential leak or wrong download")
					}
					// Some signed image CDNs return a generic content type; the driver
					// validates the actual file header after downloading.
					return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/octet-stream"}}, Body: io.NopCloser(bytes.NewReader(pngData))}, nil
				})}
				var receipts []meter.Usage
				ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipts = append(receipts, u); return nil })
				req := RequestDTO{Model: "gpt-image-2", Prompt: "edit", Resolution: "4K"}
				if edit {
					req.References = []ReferenceDTO{{Data: pngData}, {Data: pngData}}
				}
				out, e := g.Generate(ctx, req)
				if e != nil || out.Mime != "image/png" || calls != 1 || (!inline && downloads != 1) || (inline && downloads != 0) {
					t.Fatalf("%v calls %d downloads %d", e, calls, downloads)
				}
				u := receipts[len(receipts)-1]
				if !u.Settled || u.ActualCost != "0.030001" || u.CostSource != "configured_price" || u.Tokens != nil || u.TaskID != "" {
					t.Fatal(u)
				}
			})
		}
	}
}

func TestXuetianSizesRespectLimits(t *testing.T) {
	for _, ratio := range []string{"1:1", "16:9", "9:16", "3:2", "2:3", "4:3", "3:4"} {
		for _, tier := range []string{"1K", "2K", "4K"} {
			size, e := XuetianSize(ratio, tier)
			var w, h int
			fmt.Sscanf(size, "%dx%d", &w, &h)
			if e != nil || w%16 != 0 || h%16 != 0 || w > 3840 || h > 3840 || w*h < 655360 || w*h > 8294400 || w > 3*h || h > 3*w {
				t.Fatalf("%s %s = %s %v", ratio, tier, size, e)
			}
		}
	}
}
func TestXuetianFailureAndBillingBoundaries(t *testing.T) {
	for _, code := range []int{400, 401, 403, 413, 429, 500, 502, 503, 504} {
		t.Run(fmt.Sprint(code), func(t *testing.T) {
			g, _ := New("https://xuetianai.com", "secret", "0.03")
			calls := 0
			g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
				calls++
				return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(`{"error":{"message":"failed"}}`))}, nil
			})}
			settled := false
			ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { settled = settled || u.Settled; return nil })
			_, e := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test"})
			fault, retry := providerfail.Classify(e)
			if e == nil || calls != 1 || settled != (code != 504) || fault != (code != 400 && code != 413) || retry != (code != 400 && code != 413 && code != 504) {
				t.Fatalf("code %d settled %v fault %v retry %v err %v", code, settled, fault, retry, e)
			}
		})
	}
}
func TestXuetianRejectPrivateURLAndInvalidInput(t *testing.T) {
	for _, base := range []string{"http://xuetianai.com", "https://127.0.0.1", "https://xuetianai.com/api/v1"} {
		if _, e := New(base, "secret", "0.03"); e == nil {
			t.Fatal(base)
		}
	}
	for _, price := range []string{"0", "NaN", "-1", "1e3", "0.0000001"} {
		if validatePrice(price) == nil {
			t.Fatal(price)
		}
	}
	g, _ := New("https://xuetianai.com", "secret", "0.03")
	g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) { t.Fatal("invalid input submitted"); return nil, nil })}
	if _, e := g.Generate(context.Background(), RequestDTO{Model: "b/gpt-image-2", Prompt: "test"}); e == nil {
		t.Fatal("wrong model")
	}
}

func TestXuetianDownloadSafetyAndTimeout(t *testing.T) {
	for _, url := range []string{"https://127.0.0.1/private", "http://cdn.example.com/image.png"} {
		g, _ := New("https://xuetianai.com", "secret", "0.03")
		g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
			raw, _ := json.Marshal(map[string]any{"data": []any{map[string]string{"url": url}}})
			return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(raw))}, nil
		})}
		g.download = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) { t.Fatal("unsafe URL fetched"); return nil, nil })}
		if _, e := g.Generate(context.Background(), RequestDTO{Model: "gpt-image-2", Prompt: "test"}); e == nil {
			t.Fatal("unsafe URL accepted")
		}
	}
	g, _ := New("https://xuetianai.com", "secret", "0.03")
	calls := 0
	settled := false
	g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) { calls++; return nil, context.DeadlineExceeded })}
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { settled = settled || u.Settled; return nil })
	_, e := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test"})
	fault, retry := providerfail.Classify(e)
	if !fault || retry || calls != 1 || settled {
		t.Fatal("timeout must remain unresolved without retry")
	}
}
