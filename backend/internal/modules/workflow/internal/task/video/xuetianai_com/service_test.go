package seedance

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func response(body string) *http.Response {
	return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}
}
func TestCapabilitiesAndRequests(t *testing.T) {
	if len(Models) != 9 {
		t.Fatal(Models)
	}
	for _, model := range Models {
		for _, mode := range Modes(model) {
			if mode.DurationMin != 4 {
				t.Fatal(mode)
			}
			if strings.HasPrefix(model, "seedance-2.5") && mode.DurationMax != 30 {
				t.Fatal(mode)
			}
			if mode.ID == "frames" && model == "seedance-2.0" {
				t.Fatal("K line frames")
			}
		}
	}
	req := contract.VideoRequestDTO{Prompt: "test", Params: contract.VideoParamsDTO{Mode: "frames", FirstFrameAssetID: "a", LastFrameAssetID: "b", AspectRatio: "adaptive"}, Images: []contract.MediaInputDTO{{AssetID: "b", URL: "https://files.example.org/b"}, {AssetID: "a", URL: "https://files.example.org/a"}}}
	body, err := prepare("seedance-2.5", req)
	if err != nil || body.Image != "https://files.example.org/a" || body.Tail != "https://files.example.org/b" {
		t.Fatal(body, err)
	}
	req.Params.AspectRatio = "16:9"
	if _, err = prepare("seedance-2.5", req); err == nil {
		t.Fatal("fixed ratio accepted")
	}
	req.Params.Mode = "omni"
	req.Params.FirstFrameAssetID = ""
	req.Params.LastFrameAssetID = ""
	req.Images = nil
	req.Audios = []contract.MediaInputDTO{{URL: "https://files.example.org/audio"}}
	if _, err = prepare("seedance-2.0", req); err == nil {
		t.Fatal("audio-only 2.0 accepted")
	}
	if _, err = prepare("seedance-2.5", req); err != nil {
		t.Fatal(err)
	}
	req.Audios = nil
	req.Params.DurationSec = 3
	if _, err = prepare("seedance-2.5", req); err == nil {
		t.Fatal("3 seconds accepted")
	}
}
func TestSubmitPollDownload(t *testing.T) {
	s := New("https://api.example.org/api/v1", "secret", "seedance-2.0-z")
	s.interval = time.Millisecond
	posts, polls, downloads := 0, 0, 0
	s.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("Authorization") != "Bearer secret" {
			t.Fatal("auth missing")
		}
		if r.Method == "POST" {
			posts++
			if r.URL.Path != "/api/v1/video-tasks" || len(r.Header.Get("Idempotency-Key")) != 32 {
				t.Fatal("invalid submission")
			}
			var body submitRequest
			json.NewDecoder(r.Body).Decode(&body)
			if body.Model != "seedance-2.0-z" || body.Duration != 5 || body.Resolution != "720p" {
				t.Fatal(body)
			}
			return response(`{"task_id":"videotask_1","status":"queued"}`), nil
		}
		polls++
		return response(`{"task_id":"videotask_1","status":"succeeded","result":{"video_url":"https://cdn.example.org/movie?token=private"}}`), nil
	})
	s.download.Transport = transport(func(r *http.Request) (*http.Response, error) {
		downloads++
		if r.Header.Get("Authorization") != "" {
			t.Fatal("credential leaked to CDN")
		}
		v := response("video-bytes")
		v.Header.Set("Content-Type", "video/mp4")
		return v, nil
	})
	media, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "test"})
	if err != nil || string(media.Data) != "video-bytes" || posts != 1 || polls != 1 || downloads != 1 {
		t.Fatal(media, err, posts, polls, downloads)
	}
}

func TestPublicXuetianaiContract(t *testing.T) {
	s := New("https://api.example.org", "secret", "seedance-2.5-guanfang")
	s.interval = time.Millisecond
	seen := false
	s.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		if r.Method == "POST" {
			if r.URL.Path != "/api/v3/contents/generations/tasks" {
				t.Fatalf("unexpected path %s", r.URL.Path)
			}
			var body submitRequest
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Fatal(err)
			}
			if body.Model != "seedance-2.5-guanfang" || len(body.Content) != 1 || body.Content[0].Type != "text" || body.OmniReferenceTaskType != "reference" {
				t.Fatalf("unexpected public request: %+v", body)
			}
			seen = true
			return response(`{"id":"task_public","status":"queued"}`), nil
		}
		return response(`{"id":"task_public","status":"succeeded","content":{"video_url":"https://cdn.example.org/video.mp4"}}`), nil
	})
	s.download.Transport = transport(func(*http.Request) (*http.Response, error) {
		v := response("video-bytes")
		v.Header.Set("Content-Type", "video/mp4")
		return v, nil
	})
	_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "test"})
	if err != nil || !seen {
		t.Fatal(err)
	}
}
func TestErrorsCancellationAndNoSubmitRetry(t *testing.T) {
	for _, status := range []string{"failed", "expired", "succeeded_storage_failed", "unknown"} {
		t.Run(status, func(t *testing.T) {
			s := New("https://api.example.org", "secret", "seedance-2.0")
			s.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
				return response(fmt.Sprintf(`{"task_id":"job_1","status":%q,"error":{"message":"secret https://private.example.org"}}`, status)), nil
			})
			_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "test"})
			if err == nil || strings.Contains(err.Error(), "secret") {
				t.Fatal(err)
			}
		})
	}
	s := New("https://api.example.org", "secret", "seedance-2.0")
	calls := 0
	s.client.Transport = transport(func(*http.Request) (*http.Response, error) { calls++; return nil, fmt.Errorf("secret raw error") })
	_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "test"})
	if err == nil || calls != 1 || strings.Contains(err.Error(), "secret") {
		t.Fatal(calls, err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, _, err = s.GenerateVideo(ctx, contract.VideoRequestDTO{Prompt: "test"})
	if err == nil || calls != 1 {
		t.Fatal("cancelled request submitted")
	}
}

func TestSettledCostSurvivesVideoDownloadError(t *testing.T) {
	s := New("https://api.example.org", "secret", "seedance-2.0-z")
	s.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
		return response(`{"task_id":"videotask_paid","status":"succeeded","billing":{"status":"settled","customer_cost":5.2},"result":{"video_url":"invalid","token":"download-signature"}}`), nil
	})
	var receipt meter.Usage
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipt = u; return nil })
	_, _, err := s.GenerateVideo(ctx, contract.VideoRequestDTO{Prompt: "test"})
	if err == nil || !receipt.Settled || receipt.ActualCost != "5.2" || receipt.Tokens != nil {
		t.Fatal(receipt, err)
	}
}

func TestV3IDOnlySubmissionPollsWithoutResubmitting(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := New("https://api.example.org", "secret", "seedance-2.0-z")
		posts, polls, downloads := 0, 0, 0
		started := time.Now()
		s.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
			if r.Header.Get("Authorization") != "Bearer secret" {
				t.Fatal("missing upstream authorization")
			}
			if r.Method == http.MethodPost {
				posts++
				if posts != 1 || r.URL.Path != "/api/v3/contents/generations/tasks" || r.Header.Get("Idempotency-Key") == "" {
					t.Fatal("unexpected submission", r.URL.Path, posts)
				}
				v := response(`{"id":"videotask_accepted","billing":{"status":"not_billed","estimated_cost":5.2}}`)
				v.StatusCode = http.StatusAccepted
				return v, nil
			}
			polls++
			if r.Method != http.MethodGet || r.URL.Path != "/api/v3/contents/generations/tasks/videotask_accepted" || r.Header.Get("Idempotency-Key") != "" {
				t.Fatal("unexpected polling request", r.Method, r.URL.Path)
			}
			switch polls {
			case 1:
				return response(`{"id":"videotask_accepted","status":"queued"}`), nil
			case 2:
				return response(`{"id":"videotask_accepted","status":"running"}`), nil
			case 3:
				return response(`{"id":"videotask_accepted","status":"succeeded","billing":{"status":"settled","customer_cost":5.2},"content":{"video_url":"https://cdn.example.org/video.mp4?signature=private"}}`), nil
			default:
				t.Fatal("unexpected additional query")
				return nil, nil
			}
		})
		s.download.Transport = transport(func(r *http.Request) (*http.Response, error) {
			downloads++
			if r.Header.Get("Authorization") != "" || r.Header.Get("Idempotency-Key") != "" {
				t.Fatal("credential leaked to download host")
			}
			v := response("video-bytes")
			v.Header.Set("Content-Type", "video/mp4")
			return v, nil
		})
		var receipts []meter.Usage
		ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error { receipts = append(receipts, u); return nil })
		media, _, err := s.GenerateVideo(ctx, contract.VideoRequestDTO{Prompt: "test"})
		if err != nil || string(media.Data) != "video-bytes" || posts != 1 || polls != 3 || downloads != 1 || time.Since(started) != 3*s.interval {
			t.Fatal(err, posts, polls, downloads, time.Since(started))
		}
		if len(receipts) != 4 || receipts[0].TaskID != "videotask_accepted" || receipts[0].Status != "" || receipts[0].EstimatedCost != "5.2" || receipts[0].Settled {
			t.Fatalf("submission billing or status changed: %+v", receipts)
		}
		if receipts[3].Status != "succeeded" || !receipts[3].Settled || receipts[3].ActualCost != "5.2" {
			t.Fatalf("completion billing lost: %+v", receipts[3])
		}
	})
}

func TestV3IDOnlySubmissionRejectsInvalidResponses(t *testing.T) {
	for _, tc := range []struct {
		name, base, submitted, polled, want string
		polls                               int
	}{
		{name: "poll missing status", polled: `{"id":"job_1"}`, want: "查询响应缺少 status", polls: 1},
		{name: "poll mismatched id", polled: `{"id":"job_other","status":"succeeded"}`, want: "查询任务 ID 不匹配", polls: 1},
		{name: "poll mismatched task_id", polled: `{"task_id":"job_other","status":"succeeded"}`, want: "查询任务 ID 不匹配", polls: 1},
		{name: "poll conflicting aliases", polled: `{"id":"job_1","task_id":"job_other","status":"succeeded"}`, want: "查询任务 ID 不匹配", polls: 1},
		{name: "submission conflicting aliases", submitted: `{"id":"job_1","task_id":"job_other"}`, want: "任务 ID 冲突"},
		{name: "submission error code", submitted: `{"id":"job_1","error":{"code":"upstream_error"}}`, want: "提交响应包含错误"},
		{name: "submission error message", submitted: `{"id":"job_1","error":{"message":"secret https://cdn.example.org/?signature=private"}}`, want: "提交响应包含错误"},
		{name: "submission queued with error", submitted: `{"id":"job_1","status":"queued","error":{"code":"upstream_error"}}`, want: "提交响应包含错误"},
		{name: "v1 still requires status", base: "https://api.example.org/api/v1", submitted: `{"task_id":"job_1"}`, want: "提交响应缺少 status"},
		{name: "cancelled", polled: `{"id":"job_1","status":"cancelled"}`, want: "状态 cancelled", polls: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				base := tc.base
				if base == "" {
					base = "https://api.example.org"
				}
				s := New(base, "secret", "seedance-2.0-z")
				posts, polls, downloads := 0, 0, 0
				s.client.Transport = transport(func(r *http.Request) (*http.Response, error) {
					if r.Method == http.MethodPost {
						posts++
						body := tc.submitted
						if body == "" {
							body = `{"id":"job_1"}`
						}
						return response(body), nil
					}
					polls++
					if polls > tc.polls {
						t.Fatal("unexpected polling after invalid response")
					}
					return response(tc.polled), nil
				})
				s.download.Transport = transport(func(*http.Request) (*http.Response, error) {
					downloads++
					return nil, fmt.Errorf("must not download an invalid task")
				})
				_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "test"})
				if err == nil || !strings.Contains(err.Error(), tc.want) || strings.Contains(err.Error(), "secret") || strings.Contains(err.Error(), "signature") || posts != 1 || polls != tc.polls || downloads != 0 {
					t.Fatal(err, posts, polls, downloads)
				}
			})
		})
	}
}

func TestUnknownStatusDiagnosticsDoNotExposeSecrets(t *testing.T) {
	for _, status := range []string{"pending_review", "secret", "https://cdn.example.org/video.mp4?signature=private", strings.Repeat("a", 1000), "queued\nsecret"} {
		t.Run(status[:min(24, len(status))], func(t *testing.T) {
			s := New("https://api.example.org", "secret", "seedance-2.0-z")
			calls := 0
			s.client.Transport = transport(func(*http.Request) (*http.Response, error) {
				calls++
				body, _ := json.Marshal(map[string]string{"id": "job_1", "status": status})
				return response(string(body)), nil
			})
			_, _, err := s.GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "test"})
			if err == nil || !strings.Contains(err.Error(), "未知状态") || strings.Contains(err.Error(), "secret") || strings.Contains(err.Error(), "https") || len(err.Error()) > 300 || calls != 1 {
				t.Fatal(err, calls)
			}
			if status == "pending_review" && !strings.Contains(err.Error(), `"pending_review"`) {
				t.Fatal("safe status missing from diagnostic", err)
			}
		})
	}
}
