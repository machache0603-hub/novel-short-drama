package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"bytes"
	"context"
	"image"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestResumeImageDownloadBothTaskEndpoints(t *testing.T) {
	for _, path := range []string{"/api/v1/image-tasks/imgtask_paid/files/0.png", "/api/v1/image-content/imgtask_paid/0.png"} {
		t.Run(path, func(t *testing.T) {
			g, err := New("https://images.example.com", "private-key")
			if err != nil {
				t.Fatal(err)
			}
			var data bytes.Buffer
			if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
				t.Fatal(err)
			}
			query := "expires=123&signature=a%2Bb+c%2F%3D&key=first&key=second"
			calls := 0
			g.client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != "GET" || r.URL.Path != path || r.URL.RawQuery != query || r.Header.Get("Authorization") != "Bearer private-key" {
					t.Fatal("resume must only GET the exact signed file with provider auth")
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data.Bytes()))}, nil
			})
			result, err := g.Download(context.Background(), contract.ImageDeliverySource{TaskID: "imgtask_paid", URL: g.base + path + "?" + query})
			if err != nil || calls != 1 || result.Mime != "image/png" || !bytes.Equal(result.Data, data.Bytes()) {
				t.Fatalf("download error=%v calls=%d mime=%s", err, calls, result.Mime)
			}
		})
	}
}

func TestImageResultURLRejectsOtherOriginsTasksAndAmbiguousPaths(t *testing.T) {
	const base = "https://images.example.com"
	const good = "/api/v1/image-content/imgtask_paid/0.png"
	for _, raw := range []string{
		"https://attacker.example.com" + good,
		"https://images.example.com.attacker.example.com" + good,
		"https://images.example.com:444" + good,
		"https://private-key@images.example.com" + good,
		"http://images.example.com" + good,
		base + good + "#fragment",
		base + "/api/v1/image-content/imgtask_other/0.png",
		base + "/api/v1/image-tasks/imgtask_other/files/0.png",
		base + "/api/v1/image-content/imgtask_paid/../imgtask_other/0.png",
		base + "/api/v1/image-content/imgtask_paid/%2e%2e/0.png",
		base + "/api/v1/image-content/imgtask_paid%2f0.png",
		base + "/api/v1/image-content/imgtask_paid/%30.png",
		base + "/api/v1/image-content/imgtask_paid/0.png/extra",
		base + "/api/v1/image-content/imgtask_paid/0.html",
		base + "/api/v1/image-content/imgtask_paid/0.png%3fsecret=x",
		base + "/api/v1/image-content/imgtask_paid/%252e%252e/0.png",
		base + "/api/v1/other/imgtask_paid/0.png",
	} {
		t.Run(raw, func(t *testing.T) {
			g, _ := New(base, "private-key")
			g.client.Transport = testTransport(func(*http.Request) (*http.Response, error) { t.Fatal("invalid URL reached network"); return nil, nil })
			_, err := g.Download(context.Background(), contract.ImageDeliverySource{TaskID: "imgtask_paid", URL: raw + "?token=hidden-value"})
			if err == nil || strings.Contains(err.Error(), "hidden-value") || strings.Contains(err.Error(), "private-key") {
				t.Fatalf("unsafe error: %v", err)
			}
		})
	}
}

func TestImageDownloadDoesNotFollowRedirect(t *testing.T) {
	g, _ := New("https://images.example.com", "private-key")
	calls := 0
	g.client.Transport = testTransport(func(*http.Request) (*http.Response, error) {
		calls++
		return &http.Response{StatusCode: 302, Header: http.Header{"Location": {"https://attacker.example.com/file.png"}}, Body: io.NopCloser(strings.NewReader(""))}, nil
	})
	_, err := g.Download(context.Background(), contract.ImageDeliverySource{TaskID: "imgtask_paid", URL: g.base + "/api/v1/image-content/imgtask_paid/0.png"})
	if err == nil || calls != 1 {
		t.Fatalf("redirect followed: calls=%d err=%v", calls, err)
	}
}
