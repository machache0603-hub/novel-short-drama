package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestImageSubmissionClientSeparatesTransferAndPollingLimits(t *testing.T) {
	g, err := New("https://images.example.com", "private-key")
	if err != nil {
		t.Fatal(err)
	}
	before := g.client.Transport.(*http.Transport)
	submit := imageSubmissionClient(g.client)
	after := submit.Transport.(*http.Transport)
	defer after.CloseIdleConnections()
	if submit.Timeout != 15*time.Minute || after.ResponseHeaderTimeout != 90*time.Second {
		t.Fatal("submission does not have a separate upload/header window")
	}
	if g.client.Timeout != time.Minute || before.ResponseHeaderTimeout != 30*time.Second || before == after {
		t.Fatal("submission mutated polling timeout or its shared transport")
	}
	if after.Proxy != nil || after.TLSHandshakeTimeout != before.TLSHandshakeTimeout || after.MaxConnsPerHost != before.MaxConnsPerHost {
		t.Fatal("submission discarded guarded transport settings")
	}
	if _, err := after.DialContext(context.Background(), "tcp", "127.0.0.1:443"); !errors.Is(err, netguard.ErrNonPublic) {
		t.Fatal("submission lost private address protection", err)
	}
	if err := submit.CheckRedirect(&http.Request{}, nil); !errors.Is(err, http.ErrUseLastResponse) {
		t.Fatal("submission followed a credential-bearing redirect", err)
	}
}

func TestImageLargeSubmissionOutlivesPollingDeadlineWithoutChangingBytes(t *testing.T) {
	g, _ := New("https://images.example.com", "private-key")
	body := append([]byte(`{"image":["data:image/png;base64,`), bytes.Repeat([]byte("A"), 2<<20)...)
	body = append(body, []byte(`"],"prompt":"original"}`)...)
	g.client = &http.Client{Timeout: 15 * time.Millisecond, Transport: testTransport(func(r *http.Request) (*http.Response, error) {
		deadline, ok := r.Context().Deadline()
		if !ok {
			t.Fatal("client request deadline missing")
		}
		if r.Method == http.MethodPost {
			if remaining := time.Until(deadline); remaining < 14*time.Minute || remaining > 15*time.Minute {
				t.Fatal("POST inherited the short polling deadline", remaining)
			}
			if r.Header.Get("Idempotency-Key") != "original-key" || r.Header.Get("Authorization") != "Bearer private-key" || r.ContentLength != int64(len(body)) {
				t.Fatal("submission headers or original byte length changed")
			}
			// Model the time spent transmitting a large original image body.
			var sent bytes.Buffer
			chunk := make([]byte, 128<<10)
			for {
				n, err := r.Body.Read(chunk)
				sent.Write(chunk[:n])
				if err == io.EOF {
					break
				}
				if err != nil {
					t.Fatal(err)
				}
				select {
				case <-time.After(2 * time.Millisecond):
				case <-r.Context().Done():
					return nil, r.Context().Err()
				}
			}
			if !bytes.Equal(sent.Bytes(), body) {
				t.Fatal("slow submission changed original image bytes")
			}
			return taskHTTP(202, `{"task_id":"imgtask_original","status":"queued"}`), nil
		}
		if time.Until(deadline) > 15*time.Millisecond {
			t.Fatal("GET inherited the long transfer window")
		}
		<-r.Context().Done()
		return nil, r.Context().Err()
	})}
	result, err := g.request(context.Background(), http.MethodPost, "/api/v1/image-tasks", body, "original-key")
	if err != nil || result.ID != "imgtask_original" {
		t.Fatal("original upload was interrupted by polling timeout", err)
	}
	_, err = g.request(context.Background(), http.MethodGet, "/api/v1/image-tasks/imgtask_original", nil, "")
	var failure *requestFailure
	if !errors.As(err, &failure) || failure.reason != "timeout" {
		t.Fatal("polling no longer respects its short timeout", err)
	}
}

func TestImageSubmissionStillHonorsParentCancellation(t *testing.T) {
	g, _ := New("https://images.example.com", "private-key")
	g.client = &http.Client{Timeout: time.Minute, Transport: testTransport(func(r *http.Request) (*http.Response, error) {
		deadline, ok := r.Context().Deadline()
		if !ok || time.Until(deadline) > 30*time.Millisecond {
			t.Fatal("submission ignored enclosing cancellation/deadline")
		}
		<-r.Context().Done()
		return nil, r.Context().Err()
	})}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	_, err := g.request(ctx, http.MethodPost, "/api/v1/image-tasks", []byte(`{}`), "original-key")
	if err == nil || ctx.Err() == nil {
		t.Fatal("parent cancellation did not stop POST")
	}
}

func TestImageRequestRetryObserverReportsSafeMetadataAndPreservesRequest(t *testing.T) {
	g, _ := New("https://images.example.com", "sk-do-not-log-this")
	g.interval = time.Millisecond
	body := []byte(`{"prompt":"do-not-log-prompt","image":["do-not-log-image"]}`)
	var events []contract.ImageTaskRequestEvent
	ctx := contract.WithImageTaskRequestObserver(context.Background(), func(event contract.ImageTaskRequestEvent) { events = append(events, event) })
	calls := 0
	g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		data, _ := io.ReadAll(r.Body)
		if r.Method != http.MethodPost || !bytes.Equal(data, body) || r.Header.Get("Idempotency-Key") != "original-private-key" {
			t.Fatal("observer/retry altered original paid submission")
		}
		if calls == 1 {
			if trace := httptrace.ContextClientTrace(r.Context()); trace != nil && trace.WroteRequest != nil {
				trace.WroteRequest(httptrace.WroteRequestInfo{})
			}
			return taskHTTP(522, `{"error":{"message":"do-not-log-response"}}`), nil
		}
		if calls == 2 {
			if trace := httptrace.ContextClientTrace(r.Context()); trace != nil && trace.WroteRequest != nil {
				trace.WroteRequest(httptrace.WroteRequestInfo{})
			}
			return nil, &url.Error{Op: "Post", URL: "https://do-not-log-host/?secret=do-not-log-secret", Err: &net.DNSError{Name: "do-not-log-dns", Err: "do-not-log-error", IsTimeout: true}}
		}
		return taskHTTP(202, `{"task_id":"imgtask_original","status":"queued"}`), nil
	})}
	result, err := g.requestWithRetry(ctx, http.MethodPost, "/api/v1/image-tasks", body, "original-private-key")
	if err != nil || result.ID != "imgtask_original" || calls != 3 || len(events) != 2 {
		t.Fatal(err, calls, events)
	}
	for i, event := range events {
		if event.Phase != "submit" || event.Attempt != i+1 || event.BodyBytes != len(body) || !event.RequestWritten || event.Elapsed < 0 || event.RetryDelay != time.Duration(i+1)*time.Millisecond {
			t.Fatal("incorrect operational metadata", event)
		}
	}
	if events[0].Reason != "http_error" || events[0].HTTPStatus != 522 || events[1].Reason != "timeout" || events[1].HTTPStatus != 0 {
		t.Fatal("wrong safe error categories", events)
	}
	encoded, _ := json.Marshal(events)
	if strings.Contains(string(encoded), "do-not-log") || strings.Contains(string(encoded), "original-private-key") || strings.Contains(string(encoded), "images.example.com") {
		t.Fatal("retry diagnostics disclosed request data")
	}
}

func TestImagePollingObserverHasNoSubmissionBodyOrKey(t *testing.T) {
	g, _ := New("https://images.example.com", "private-key")
	g.interval = time.Millisecond
	var events []contract.ImageTaskRequestEvent
	ctx := contract.WithImageTaskRequestObserver(context.Background(), func(event contract.ImageTaskRequestEvent) { events = append(events, event) })
	calls := 0
	g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Method != http.MethodGet || r.Header.Get("Idempotency-Key") != "" || r.ContentLength != 0 {
			t.Fatal("polling was converted into a submission")
		}
		if calls == 1 {
			return nil, io.ErrUnexpectedEOF
		}
		return taskHTTP(200, `{"task_id":"imgtask_original","status":"running"}`), nil
	})}
	_, err := g.requestWithRetry(ctx, http.MethodGet, "/api/v1/image-tasks/imgtask_original", nil, "")
	if err != nil || calls != 2 || len(events) != 1 || events[0].Phase != "poll" || events[0].BodyBytes != 0 || events[0].Reason != "response_read" || events[0].RequestWritten {
		t.Fatal(err, calls, events)
	}
}

func TestImageEarlyResponseDoesNotClaimSubmissionWasFullyWritten(t *testing.T) {
	for _, reason := range []string{"http_error", "response_read", "response_invalid"} {
		t.Run(reason, func(t *testing.T) {
			g, _ := New("https://images.example.com", "private-key")
			g.client = &http.Client{Transport: testTransport(func(r *http.Request) (*http.Response, error) {
				// A server can answer before consuming the request body. An
				// interrupted write is not evidence of a fully written request.
				if trace := httptrace.ContextClientTrace(r.Context()); trace != nil && trace.WroteRequest != nil {
					trace.WroteRequest(httptrace.WroteRequestInfo{Err: io.ErrUnexpectedEOF})
				}
				if reason == "http_error" {
					return taskHTTP(522, `{}`), nil
				}
				resp := taskHTTP(200, `invalid json`)
				if reason == "response_read" {
					reader, writer := io.Pipe()
					_ = writer.CloseWithError(io.ErrUnexpectedEOF)
					resp.Body = reader
				}
				return resp, nil
			})}
			_, err := g.request(context.Background(), http.MethodPost, "/api/v1/image-tasks", []byte(`{"image":["original"]}`), "original-key")
			var failure *requestFailure
			if !errors.As(err, &failure) || failure.reason != reason || failure.written {
				t.Fatal("early response claimed an incomplete submission was fully written", err)
			}
		})
	}
}
