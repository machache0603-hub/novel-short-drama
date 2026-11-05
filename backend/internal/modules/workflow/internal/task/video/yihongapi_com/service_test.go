package yihong

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/providerfail"
)

type transportFunc func(*http.Request) (*http.Response, error)

func (fn transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }
func response(code int, body string) *http.Response {
	return &http.Response{StatusCode: code, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}
}
func setup(fn transportFunc) *service {
	s := New("https://yihongapi.com/v1", "sk-test-secret", "seedance2.5 super")
	s.client.Transport, s.upload.Transport, s.download.Transport = fn, fn, fn
	return s
}

func TestUploadSubmitPollDownloadOnce(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		posts, uploads, polls, downloads := 0, 0, 0, 0
		s := setup(func(r *http.Request) (*http.Response, error) {
			if r.Header.Get("Authorization") != "Bearer sk-test-secret" {
				t.Fatal("missing auth")
			}
			switch r.URL.Path {
			case "/v1/uploads":
				uploads++
				reader, err := r.MultipartReader()
				if err != nil {
					t.Fatal(err)
				}
				part, err := reader.NextPart()
				if err != nil {
					t.Fatal(err)
				}
				data, _ := io.ReadAll(part)
				if part.FormName() != "file" || part.FileName() != "参考.png" || string(data) != "png-data" {
					t.Fatal("bad upload")
				}
				if _, err = reader.NextPart(); err != io.EOF {
					t.Fatal("extra multipart fields", err)
				}
				return response(200, `{"url":"https://yihongapi.com/v1/uploads/ref.png"}`), nil
			case "/v1/videos":
				posts++
				var body map[string]any
				_ = json.NewDecoder(r.Body).Decode(&body)
				images, ok := body["image_urls"].([]any)
				if !ok || images[0] != "https://yihongapi.com/v1/uploads/ref.png" || len(body) != 6 {
					t.Fatal(body)
				}
				return response(202, `{"id":"task_1","status":"queued"}`), nil
			case "/v1/videos/task_1":
				polls++
				if time.Since(start) < time.Duration(polls)*15*time.Second {
					t.Fatal("polled too frequently")
				}
				if polls == 1 {
					return response(503, `{"message":"temporary"}`), nil
				}
				if polls == 2 {
					return response(200, `{"id":"task_1","status":"in_progress"}`), nil
				}
				return response(200, `{"id":"task_1","status":"completed"}`), nil
			case "/v1/videos/task_1/content":
				downloads++
				return response(200, "\x00\x00\x00\x18ftypisom"), nil
			}
			t.Fatal("unexpected path", r.URL.Path)
			return nil, nil
		})
		var receipts []meter.Usage
		ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipts = append(receipts, u); return nil })
		out, tokens, err := s.GenerateVideo(ctx, contract.VideoRequestDTO{Prompt: "图1", Params: contract.VideoParamsDTO{Mode: "omni", DurationSec: 10}, Images: []contract.MediaInputDTO{{Name: "参考.png", Mime: "image/png", Data: []byte("png-data")}}})
		if err != nil || out.Mime != "video/mp4" || tokens != 0 || posts != 1 || uploads != 1 || polls != 3 || downloads != 1 {
			t.Fatal(out, tokens, err, posts, uploads, polls, downloads)
		}
		last := receipts[len(receipts)-1]
		if last.TaskID != "task_1" || last.Status != "succeeded" || last.DurationSec != 10 || last.ActualCost != "" || last.Tokens != nil {
			t.Fatal("invented upstream billing", last)
		}
		if s.download.Timeout != 600*time.Second || s.pollTimeout < 30*time.Minute {
			t.Fatal("incorrect timeouts")
		}
	})
}

func TestSubmitOnly503MayFallback(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		for _, code := range []int{400, 401, 403, 404, 422, 429, 500, 502, 503} {
			started := time.Now()
			calls := 0
			s := setup(func(r *http.Request) (*http.Response, error) {
				calls++
				return response(code, `{"message":"rejected sk-test-secret"}`), nil
			})
			_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "p"})
			fault, retry := providerfail.Classify(err)
			if code == 503 && time.Since(started) < time.Minute {
				t.Fatal("503 fallback did not back off")
			}
			if (code == 400 || code == 422) && fault {
				t.Fatal("invalid user parameters marked provider unhealthy")
			}
			if err == nil || calls != 1 || retry != (code == 503) || strings.Contains(err.Error(), "sk-test-secret") {
				t.Fatal(code, calls, err, retry)
			}
		}
		for _, body := range []string{`{"status":"queued"}`, `{"id":"../escape","status":"queued"}`, `not-json`} {
			s := setup(func(r *http.Request) (*http.Response, error) { return response(200, body), nil })
			_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "p"})
			_, retry := providerfail.Classify(err)
			if err == nil || retry {
				t.Fatal(err, retry)
			}
		}
		s := setup(func(r *http.Request) (*http.Response, error) { return nil, errors.New("network") })
		_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "p"})
		_, retry := providerfail.Classify(err)
		if err == nil || retry {
			t.Fatal("ambiguous POST retried", err)
		}
	})
}

func TestFailureAndTimeoutNeverResubmit(t *testing.T) {
	for _, terminal := range []string{"failed", "timeout", "bad-download"} {
		t.Run(terminal, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				posts := 0
				s := setup(func(r *http.Request) (*http.Response, error) {
					if r.Method == "POST" {
						posts++
						return response(200, `{"id":"task_keep","status":"queued"}`), nil
					}
					if terminal == "failed" {
						return response(200, `{"id":"task_keep","status":"failed","error":{"message":"generation failed"}}`), nil
					}
					if terminal == "bad-download" {
						if strings.HasSuffix(r.URL.Path, "/content") {
							return response(200, "<html>wrong data</html>"), nil
						}
						return response(200, `{"id":"task_keep","status":"completed"}`), nil
					}
					return response(429, `{"message":"busy"}`), nil
				})
				_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "p"})
				if err == nil || posts != 1 || !strings.Contains(err.Error(), "task_keep") {
					t.Fatal(posts, err)
				}
			})
		})
	}
}

func TestFramesAndRedirectCredentialBoundary(t *testing.T) {
	s := setup(func(r *http.Request) (*http.Response, error) { t.Fatal("unexpected upload"); return nil, nil })
	req := contract.VideoRequestDTO{Prompt: "帧", Params: contract.VideoParamsDTO{Mode: "frames", FirstFrameAssetID: "a", LastFrameAssetID: "b"}, Images: []contract.MediaInputDTO{{AssetID: "b", URL: "https://example.com/b.png"}, {AssetID: "a", URL: "https://example.com/a.png"}}}
	body, prepared, err := prepare(s.model, req)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.references(context.Background(), prepared, &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Images) != 0 || len(body.Media) != 2 || body.Media[0].URL != "https://example.com/a.png" || body.Media[1].Type != "last_frame" {
		t.Fatal(body)
	}
	r, _ := http.NewRequest("GET", "https://cdn.example.com/video.mp4", nil)
	r.Header.Set("Authorization", "Bearer sk-test-secret")
	r.Header.Set("Cookie", "session=x")
	if err = downloadRedirect(r, nil); err != nil || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
		t.Fatal(err, r.Header)
	}
	r.URL, _ = url.Parse("https://127.0.0.1/video")
	if downloadRedirect(r, nil) == nil {
		t.Fatal("private redirect allowed")
	}
}
