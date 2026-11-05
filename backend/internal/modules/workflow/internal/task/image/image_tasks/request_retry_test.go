package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/providerfail"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func taskHTTP(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body))}
}

func successfulTaskJSON(t *testing.T, id string) string {
	t.Helper()
	return fmt.Sprintf(`{"task_id":%q,"status":"succeeded","billing":{"status":"settled","customer_cost":0.2},"result":{"data":[{"b64_json":%q}]}}`, id, base64.StdEncoding.EncodeToString(downloadPNG(t)))
}

func TestTransientImageSubmissionReusesExactBodyAndKey(t *testing.T) {
	for _, status := range []int{0, 429, 500, 502, 503, 504, 522, 524} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			g, _ := New("https://images.example.com", "secret")
			g.interval = time.Millisecond
			calls := 0
			var original []byte
			var originalKey string
			var checkpoints []contract.ImageTaskSubmission
			ctx := contract.WithImageTaskRecorder(context.Background(), func(s contract.ImageTaskSubmission) error {
				checkpoints = append(checkpoints, s)
				return nil
			})
			g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != http.MethodPost || r.URL.String() != "https://images.example.com/api/v1/image-tasks" || len(checkpoints) != 1 {
					t.Fatal("must checkpoint before any original/retried POST", r.Method, r.URL, len(checkpoints))
				}
				body, _ := io.ReadAll(r.Body)
				if calls == 1 {
					original, originalKey = body, r.Header.Get("Idempotency-Key")
					if status == 0 {
						return nil, io.ErrUnexpectedEOF
					}
					return taskHTTP(status, `<html>gateway temporarily unavailable</html>`), nil
				}
				if originalKey == "" || r.Header.Get("Idempotency-Key") != originalKey || !bytes.Equal(body, original) || !bytes.Equal(body, checkpoints[0].Body) || checkpoints[0].IdempotencyKey != originalKey {
					t.Fatal("retry changed request body/key or checkpoint")
				}
				return taskHTTP(200, successfulTaskJSON(t, "imgtask_retry")), nil
			})}
			media, err := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "保留同一个请求", References: []ReferenceDTO{{Data: downloadPNG(t)}}})
			if err != nil || calls != 2 || media.Mime != "image/png" || len(checkpoints) != 2 || checkpoints[1].TaskID != "imgtask_retry" || !bytes.Equal(checkpoints[1].Body, original) {
				t.Fatal("retry failed", err, calls, len(checkpoints))
			}
		})
	}
}

func TestImagePollingRetriesSameTaskWithoutSubmissionOrFailedBilling(t *testing.T) {
	g, _ := New("https://images.example.com", "secret")
	g.interval = time.Millisecond
	posts, gets := 0, 0
	ctx := meter.WithObserver(context.Background(), func(u meter.Usage) error {
		if u.Status == "failed" || (u.Settled && u.ActualCost == "0") {
			t.Fatal("temporary polling error must not report failure/refund", u)
		}
		return nil
	})
	g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method == http.MethodPost {
			posts++
			return taskHTTP(202, `{"task_id":"imgtask_poll","status":"queued"}`), nil
		}
		gets++
		if r.URL.Path != "/api/v1/image-tasks/imgtask_poll" || r.Header.Get("Idempotency-Key") != "" {
			t.Fatal("poll changed original task", r.URL)
		}
		switch gets {
		case 1:
			return taskHTTP(522, "gateway timeout"), nil
		case 2:
			return nil, io.EOF
		case 3:
			return taskHTTP(429, `{}`), nil
		case 4:
			return taskHTTP(200, `{"status":"running"}`), nil
		default:
			return taskHTTP(200, successfulTaskJSON(t, "imgtask_poll")), nil
		}
	})}
	media, err := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test"})
	if err != nil || posts != 1 || gets != 5 || media.Mime != "image/png" {
		t.Fatal(err, posts, gets)
	}
}

func TestImageDefinitiveSubmissionRejectionsDoNotRetry(t *testing.T) {
	for _, status := range []int{400, 401, 403, 404, 413, 422} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			g, _ := New("https://images.example.com", "secret")
			calls := 0
			g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
				calls++
				return taskHTTP(status, `{"error":{"message":"rejected"}}`), nil
			})}
			_, err := g.Generate(context.Background(), RequestDTO{Model: "gpt-image-2", Prompt: "test"})
			var pending *contract.ImageTaskPendingError
			var terminal *contract.ImageTaskTerminalError
			if !errors.As(err, &terminal) || errors.As(err, &pending) || calls != 1 {
				t.Fatal("definitive rejection must stop", err, calls)
			}
		})
	}
}

func TestUnresolvedImageRequestsStayPendingAndNeverFailOver(t *testing.T) {
	for _, status := range []int{429, 522} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			g, _ := New("https://images.example.com", "secret")
			g.interval = time.Millisecond
			calls := 0
			g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
				calls++
				return taskHTTP(status, `{}`), nil
			})}
			ctx, cancel := context.WithTimeout(context.Background(), 35*time.Millisecond)
			defer cancel()
			_, err := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test"})
			var pending *contract.ImageTaskPendingError
			_, retry := providerfail.Classify(err)
			if !errors.As(err, &pending) || retry || calls < 2 {
				t.Fatal("ambiguous acceptance must remain pending without failover", err, retry, calls)
			}
		})
	}
}

func TestResumeImageTaskOnlyQueriesOriginalTask(t *testing.T) {
	for _, state := range []string{"succeeded", "failed", "expired", "succeeded_storage_failed", "unknown", "wrong_id", "http404"} {
		t.Run(state, func(t *testing.T) {
			g, _ := New("https://images.example.com", "secret")
			calls := 0
			g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != http.MethodGet || r.URL.Path != "/api/v1/image-tasks/imgtask_original" {
					t.Fatal("resume must not submit another generation")
				}
				if state == "succeeded" {
					return taskHTTP(200, successfulTaskJSON(t, "imgtask_original")), nil
				}
				if state == "wrong_id" {
					return taskHTTP(200, successfulTaskJSON(t, "imgtask_other")), nil
				}
				if state == "http404" {
					return taskHTTP(404, `{}`), nil
				}
				return taskHTTP(200, fmt.Sprintf(`{"status":%q,"error":{"message":"upstream state"}}`, state)), nil
			})}
			media, err := g.Resume(context.Background(), contract.ImageTaskSubmission{Base: g.base, Credential: g.key, TaskID: "imgtask_original"})
			var pending *contract.ImageTaskPendingError
			isPending := errors.As(err, &pending)
			if calls != 1 || (state == "succeeded" && (err != nil || media.Mime != "image/png")) || (state == "failed" && (err == nil || isPending)) || (state != "succeeded" && state != "failed" && !isPending) {
				t.Fatal("wrong resume outcome", state, err, calls)
			}
		})
	}
}

func TestImageSubmissionCheckpointPrecedesPOSTAndAcceptedID(t *testing.T) {
	for _, failureAt := range []int{1, 2} {
		t.Run(fmt.Sprint(failureAt), func(t *testing.T) {
			g, _ := New("https://images.example.com", "secret")
			calls, checkpoints := 0, 0
			g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
				calls++
				return taskHTTP(202, `{"task_id":"imgtask_recorded","status":"queued"}`), nil
			})}
			ctx := contract.WithImageTaskRecorder(context.Background(), func(s contract.ImageTaskSubmission) error {
				checkpoints++
				if !json.Valid(s.Body) || s.IdempotencyKey == "" || (checkpoints == 2 && s.TaskID != "imgtask_recorded") {
					t.Fatal("incomplete checkpoint")
				}
				if checkpoints == failureAt {
					return errors.New("storage temporarily unavailable")
				}
				return nil
			})
			_, err := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test"})
			var pending *contract.ImageTaskPendingError
			if err == nil || calls != failureAt-1 || errors.As(err, &pending) != (failureAt == 2) {
				t.Fatal("checkpoint failure mishandled", err, calls, checkpoints)
			}
		})
	}
}

func TestResumeUnconfirmedSubmissionRetainsPersistedRequest(t *testing.T) {
	g, _ := New("https://images.example.com", "secret")
	source := contract.ImageTaskSubmission{Base: g.base, Credential: g.key, IdempotencyKey: "original-submit-key", Body: []byte("{\n \"prompt\": \"original body\", \"model\": \"gpt-image-2\"\n}")}
	encoded, err := json.Marshal(source)
	if err != nil {
		t.Fatal(err)
	}
	var restored contract.ImageTaskSubmission
	if err = json.Unmarshal(encoded, &restored); err != nil {
		t.Fatal(err)
	}
	calls := 0
	g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		body, _ := io.ReadAll(r.Body)
		if r.Method != http.MethodPost || r.Header.Get("Idempotency-Key") != source.IdempotencyKey || !bytes.Equal(body, source.Body) {
			t.Fatal("recovery mutated original key or bytes")
		}
		return taskHTTP(200, successfulTaskJSON(t, "imgtask_restored")), nil
	})}
	if _, err = g.Resume(context.Background(), restored); err != nil || calls != 1 {
		t.Fatal(err, calls)
	}
}

func TestRetryAfterWaitRemainsCancellable(t *testing.T) {
	g, _ := New("https://images.example.com", "secret")
	g.interval = time.Millisecond
	calls := 0
	g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
		calls++
		r := taskHTTP(429, `{}`)
		r.Header.Set("Retry-After", "60")
		return r, nil
	})}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Millisecond)
	defer cancel()
	_, err := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test"})
	var pending *contract.ImageTaskPendingError
	if !errors.As(err, &pending) || calls != 1 {
		t.Fatal("Retry-After was ignored or cancellation lost", err, calls)
	}
}

func TestIdempotencyConflictRemainsPendingWithoutRefundOrFastRetry(t *testing.T) {
	g, _ := New("https://images.example.com", "secret")
	calls := 0
	g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
		calls++
		return taskHTTP(409, `{"error":{"message":"idempotency conflict"}}`), nil
	})}
	ctx := meter.WithObserver(context.Background(), func(meter.Usage) error {
		t.Fatal("conflicting idempotent request may already exist; do not mark it not_billed")
		return nil
	})
	_, err := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test"})
	var pending *contract.ImageTaskPendingError
	var delayed interface{ RetryDelay() time.Duration }
	_, failover := providerfail.Classify(err)
	if !errors.As(err, &pending) || !errors.As(err, &delayed) || delayed.RetryDelay() < 15*time.Minute || failover || calls != 1 {
		t.Fatal("conflict lost uncertain original task", err, calls, failover)
	}
}

func TestReplayedSubmissionRejectionCannotProveOriginalWasNotAccepted(t *testing.T) {
	for _, recovery := range []bool{false, true} {
		t.Run(fmt.Sprint(recovery), func(t *testing.T) {
			g, _ := New("https://images.example.com", "secret")
			g.interval = time.Millisecond
			calls := 0
			g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
				calls++
				if !recovery && calls == 1 {
					return taskHTTP(522, "gateway timeout after acceptance"), nil
				}
				return taskHTTP(403, `{"error":{"message":"key permissions changed"}}`), nil
			})}
			ctx := meter.WithObserver(context.Background(), func(meter.Usage) error {
				t.Fatal("replay rejection does not prove original submission not billed")
				return nil
			})
			var err error
			if recovery {
				_, err = g.Resume(ctx, contract.ImageTaskSubmission{Base: g.base, Credential: g.key, IdempotencyKey: "existing", Body: []byte(`{"model":"gpt-image-2","prompt":"original"}`)})
			} else {
				_, err = g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test"})
			}
			var pending *contract.ImageTaskPendingError
			var terminal *contract.ImageTaskTerminalError
			_, failover := providerfail.Classify(err)
			wantCalls := 2
			if recovery {
				wantCalls = 1
			}
			if !errors.As(err, &pending) || errors.As(err, &terminal) || failover || calls != wantCalls {
				t.Fatal("uncertain original must remain pending", err, failover, calls)
			}
		})
	}
}
