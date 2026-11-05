package miaowu

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"reflect"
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
	s := New("https://api.miaowuai.store/v1", "test-secret-key", "seedance-2.0-mini")
	s.client.Transport, s.download.Transport = fn, fn
	return s
}

func TestSubmitPollAndDownloadResolutionReceipt(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		posts, polls, downloads := 0, 0, 0
		s := setup(func(r *http.Request) (*http.Response, error) {
			if r.Header.Get("Authorization") != "Bearer test-secret-key" {
				t.Fatal("缺少鉴权")
			}
			switch r.URL.Path {
			case "/v1/videos":
				posts++
				var body map[string]any
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
					t.Fatal(err)
				}
				if len(body) != 6 || body["model"] != "seedance-2.0-mini" || body["seconds"] != float64(15) || body["resolution"] != "720p" || body["image_urls"].([]any)[0] != "https://example.com/ref.png" {
					t.Fatal(body)
				}
				return response(202, `{"id":"task_one","status":"queued"}`), nil
			case "/v1/videos/task_one":
				polls++
				expected := []time.Duration{2, 6, 14, 24}[polls-1] * time.Second
				if time.Since(start) != expected {
					t.Fatal("轮询退避不正确", time.Since(start))
				}
				if polls == 1 {
					return response(503, `{"error":"busy"}`), nil
				}
				if polls == 2 {
					return response(429, `{"error":{"message":"rate limit"}}`), nil
				}
				if polls == 3 {
					return response(200, `{"status":"in_progress"}`), nil
				}
				return response(200, `{"id":"task_one","status":"completed","url":"/v1/dream/tasks/task_one/content"}`), nil
			case "/v1/dream/tasks/task_one/content":
				downloads++
				return response(200, "\x00\x00\x00\x18ftypisom"), nil
			default:
				t.Fatal("意外路径", r.URL.Path)
				return nil, nil
			}
		})
		var receipt meter.Usage
		ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipt = u; return nil })
		var phases []string
		ctx = contract.WithVideoProgress(ctx, func(p contract.VideoProgressDTO) { phases = append(phases, p.Phase) })
		out, tokens, err := s.GenerateVideo(ctx, contract.VideoRequestDTO{Prompt: "参考图", Params: contract.VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p"}, Images: []contract.MediaInputDTO{{URL: "https://example.com/ref.png"}}})
		if err != nil || out.Mime != "video/mp4" || tokens != 0 || posts != 1 || polls != 4 || downloads != 1 {
			t.Fatal(out, tokens, err, posts, polls, downloads)
		}
		if !reflect.DeepEqual(phases, []string{"submitting", "accepted", "generating", "downloading"}) {
			t.Fatal("progress stages", phases)
		}
		if receipt.TaskID != "task_one" || receipt.Status != "succeeded" || receipt.DurationSec != 15 || receipt.Resolution != "720p" || receipt.ActualCost != "" || receipt.Tokens != nil {
			t.Fatal(receipt)
		}
		if s.pollTimeout != 90*time.Minute || s.download.Timeout != 600*time.Second {
			t.Fatal("等待时限不正确")
		}
	})
}

func TestSubmitErrorsNeverRetryOrLeakSecrets(t *testing.T) {
	for _, code := range []int{400, 401, 403, 404, 422, 429, 500, 502, 503} {
		calls := 0
		s := setup(func(r *http.Request) (*http.Response, error) {
			calls++
			return response(code, `{"error":{"message":"test-secret-key https://example.com/ref?token=private-query"}}`), nil
		})
		_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "p"})
		fault, retry := providerfail.Classify(err)
		if err == nil || retry || calls != 1 || strings.Contains(err.Error(), "test-secret-key") || strings.Contains(err.Error(), "private-query") {
			t.Fatal(code, calls, err)
		}
		if (code == 400 || code == 422) && fault {
			t.Fatal("参数错误不应熔断服务商")
		}
	}
	for _, body := range []string{`{"error":"bad parameter"}`, `{"id":"../escape"}`, `not-json`} {
		s := setup(func(r *http.Request) (*http.Response, error) { return response(200, body), nil })
		_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "p"})
		_, retry := providerfail.Classify(err)
		if err == nil || retry {
			t.Fatal(err, retry)
		}
	}
	s := setup(func(r *http.Request) (*http.Response, error) { return nil, errors.New("uncertain POST") })
	_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "p"})
	_, retry := providerfail.Classify(err)
	if err == nil || retry {
		t.Fatal(err, retry)
	}
}

func TestFailureTimeoutAndBadDownloadKeepTaskID(t *testing.T) {
	for _, state := range []string{"failed", "timeout", "bad-download"} {
		t.Run(state, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				posts := 0
				s := setup(func(r *http.Request) (*http.Response, error) {
					if r.Method == "POST" {
						posts++
						return response(200, `{"id":"keep_id"}`), nil
					}
					if state == "timeout" {
						return response(429, `{"error":"busy"}`), nil
					}
					if state == "failed" {
						return response(200, `{"status":"failed","error":"审核失败"}`), nil
					}
					if strings.HasSuffix(r.URL.Path, "/content") {
						return response(200, "<html>expired</html>"), nil
					}
					return response(200, `{"status":"completed"}`), nil
				})
				start := time.Now()
				_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "p"})
				if err == nil || posts != 1 || !strings.Contains(err.Error(), "keep_id") {
					t.Fatal(posts, err)
				}
				if state == "failed" && !strings.Contains(err.Error(), "审核失败") {
					t.Fatal(err)
				}
				if state == "timeout" && time.Since(start) != 90*time.Minute {
					t.Fatal(time.Since(start))
				}
			})
		})
	}
}

func TestDownloadCredentialAndURLBoundary(t *testing.T) {
	for _, raw := range []string{"https://cdn.example.com/video.mp4?signature=x", "https://api.miaowuai.store/public/video.mp4", "/v1/dream/tasks/id/content", ""} {
		s := setup(func(r *http.Request) (*http.Response, error) {
			wantAuth := raw == "" || strings.HasPrefix(raw, "/v1/dream")
			if (r.Header.Get("Authorization") != "") != wantAuth {
				t.Fatal("密钥边界错误", r.URL.Host)
			}
			return response(200, "\x00\x00\x00\x18ftypisom"), nil
		})
		if _, err := s.fetch(context.Background(), "id", raw); err != nil {
			t.Fatal(err)
		}
	}
	s := setup(func(r *http.Request) (*http.Response, error) { t.Fatal("不应发起请求"); return nil, nil })
	for _, raw := range []string{"https://127.0.0.1/video", "http://example.com/video", "//example.com/video", "https://user:pass@example.com/video"} {
		if _, err := s.fetch(context.Background(), "id", raw); err == nil {
			t.Fatal("接受非法链接", raw)
		}
	}
	r, _ := http.NewRequest("GET", "https://cdn.example.com/video.mp4", nil)
	r.Header.Set("Authorization", "Bearer secret")
	r.Header.Set("Cookie", "session=x")
	if err := downloadRedirect(r, nil); err != nil || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
		t.Fatal(err, r.Header)
	}
	r, _ = http.NewRequest("GET", "https://127.0.0.1/video", nil)
	if downloadRedirect(r, nil) == nil {
		t.Fatal("接受内网重定向")
	}
}
