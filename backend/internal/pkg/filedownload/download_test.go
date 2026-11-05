package filedownload

import (
	"backend/internal/pkg/netguard"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type brokenReader struct{ data *bytes.Reader }

func (r brokenReader) Read(p []byte) (int, error) {
	if r.data.Len() == 0 {
		return 0, io.ErrUnexpectedEOF
	}
	return r.data.Read(p)
}
func (r brokenReader) Close() error { return nil }

type unreadableBody struct{ t *testing.T }

func (r unreadableBody) Read([]byte) (int, error) {
	r.t.Error("read rejected response body")
	return 0, io.EOF
}
func (r unreadableBody) Close() error             { return nil }
func noWait(context.Context, time.Duration) error { return nil }

func TestDownloadClientHasIndependentLongTransferDeadline(t *testing.T) {
	api := netguard.NewPublicHTTPClient(time.Minute)
	download := Client(api)
	defer api.CloseIdleConnections()
	defer download.CloseIdleConnections()
	if api.Timeout != time.Minute || api.Transport.(*http.Transport).ResponseHeaderTimeout != 30*time.Second || download.Timeout != 630*time.Second || download.Transport.(*http.Transport).ResponseHeaderTimeout != 90*time.Second {
		t.Fatal("file window changed API window or remained too short")
	}
	if download.CheckRedirect(nil, nil) != http.ErrUseLastResponse {
		t.Fatal("redirect would expose credentials")
	}
}

func TestGetResumesOnlyMatchingEntityAndRange(t *testing.T) {
	content := []byte("complete-original-image-bytes")
	calls := 0
	client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Method != "GET" || r.Header.Get("Accept-Encoding") != "identity" {
			t.Fatal("wrong request")
		}
		if calls == 1 {
			return &http.Response{StatusCode: 200, Header: http.Header{"Etag": {`"image-1"`}}, ContentLength: int64(len(content)), Body: brokenReader{bytes.NewReader(content[:7])}}, nil
		}
		if calls != 2 || r.Header.Get("Range") != "bytes=7-" || r.Header.Get("If-Range") != `"image-1"` {
			t.Fatal("missing exact resume")
		}
		return &http.Response{StatusCode: 206, Header: http.Header{"Etag": {`"image-1"`}, "Content-Range": {fmt.Sprintf("bytes 7-%d/%d", len(content)-1, len(content))}}, ContentLength: int64(len(content) - 7), Body: io.NopCloser(bytes.NewReader(content[7:]))}, nil
	})}
	got, err := Get(context.Background(), client, "https://files.example.com/original.png", nil, noWait)
	if err != nil || !bytes.Equal(got, content) || calls != 2 {
		t.Fatalf("partial data lost or duplicated: %q %v", got, err)
	}
}

func TestGetDiscardsUnsafePartialResponses(t *testing.T) {
	for _, kind := range []string{"ignored-range", "changed-etag", "wrong-offset", "changed-total", "range-416", "weak-etag", "missing-etag"} {
		t.Run(kind, func(t *testing.T) {
			old := []byte("old-image-content")
			replacement := []byte("new-complete-result")
			calls := 0
			client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
				calls++
				if calls == 1 {
					tag := `"old"`
					if kind == "weak-etag" {
						tag = `W/"old"`
					}
					if kind == "missing-etag" {
						tag = ""
					}
					return &http.Response{StatusCode: 200, Header: http.Header{"Etag": {tag}}, ContentLength: int64(len(old)), Body: brokenReader{bytes.NewReader(old[:4])}}, nil
				}
				if kind == "weak-etag" || kind == "missing-etag" {
					if r.Header.Get("Range") != "" {
						t.Fatal("resumed without strong validator")
					}
				} else if calls == 2 && r.Header.Get("Range") != "bytes=4-" {
					t.Fatal("did not attempt safe resume")
				}
				if calls == 2 && kind != "ignored-range" && kind != "weak-etag" && kind != "missing-etag" {
					status := 206
					tag := `"old"`
					span := fmt.Sprintf("bytes 4-%d/%d", len(old)-1, len(old))
					switch kind {
					case "changed-etag":
						tag = `"new"`
					case "wrong-offset":
						span = "bytes 3-16/17"
					case "changed-total":
						span = "bytes 4-16/99"
					case "range-416":
						status = 416
					}
					return &http.Response{StatusCode: status, Header: http.Header{"Etag": {tag}, "Content-Range": {span}}, Body: unreadableBody{t}}, nil
				}
				if calls == 3 && r.Header.Get("Range") != "" {
					t.Fatal("unsafe old partial retained")
				}
				return &http.Response{StatusCode: 200, ContentLength: int64(len(replacement)), Body: io.NopCloser(bytes.NewReader(replacement))}, nil
			})}
			got, err := Get(context.Background(), client, "https://files.example.com/result", nil, noWait)
			if err != nil || !bytes.Equal(got, replacement) {
				t.Fatalf("combined different representations: %q %v", got, err)
			}
		})
	}
}

func TestGetTransientResponsesBackOffAndNeverReadErrorBodies(t *testing.T) {
	calls := 0
	delays := []time.Duration{}
	client := &http.Client{Transport: transport(func(*http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			return &http.Response{StatusCode: 503, Header: http.Header{"Retry-After": {"2"}}, Body: unreadableBody{t}}, nil
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("complete"))}, nil
	})}
	got, err := Get(context.Background(), client, "https://files.example.com/result", nil, func(_ context.Context, delay time.Duration) error { delays = append(delays, delay); return nil })
	if err != nil || string(got) != "complete" || calls != 2 || len(delays) != 1 || delays[0] != 2*time.Second {
		t.Fatal("Retry-After ignored", err, delays)
	}
}

func TestGetRetriesAreBoundedAndErrorsArePrivate(t *testing.T) {
	for _, status := range []int{401, 403, 404, 410, 429, 503} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			calls := 0
			client := &http.Client{Transport: transport(func(*http.Request) (*http.Response, error) {
				calls++
				h := http.Header{}
				if status == 429 {
					h.Set("Retry-After", "120")
				}
				return &http.Response{StatusCode: status, Header: h, Body: unreadableBody{t}}, nil
			})}
			_, err := Get(context.Background(), client, "https://files.example.com/result?secret=signed", http.Header{"Authorization": {"Bearer private-key"}}, noWait)
			var failure *Error
			if !errors.As(err, &failure) || strings.Contains(err.Error(), "signed") || strings.Contains(err.Error(), "private-key") {
				t.Fatal("unsafe diagnostics", err)
			}
			want := 1
			if status == 503 {
				want = 3
			}
			if calls != want {
				t.Fatal("unbounded or missing retries", calls)
			}
			if status == 429 && failure.RetryDelay() != 120*time.Second {
				t.Fatal("rate limit not preserved")
			}
			if status == 401 && failure.RetryDelay() < 15*time.Minute {
				t.Fatal("permanent error hot loop")
			}
			if (status == 403 || status == 404 || status == 410) && failure.RetryDelay() != 0 {
				t.Fatal("potentially delayed file received a long retry cooldown")
			}
		})
	}
}

func TestGetRejectsOversizeWithoutReadingAndHonorsCancellation(t *testing.T) {
	client := &http.Client{Transport: transport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, ContentLength: MaxBytes + 1, Body: unreadableBody{t}}, nil
	})}
	if _, err := Get(context.Background(), client, "https://files.example.com/result", nil, noWait); err == nil {
		t.Fatal("oversize accepted")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := Wait(ctx, time.Hour); !errors.Is(err, context.Canceled) {
		t.Fatal("retry ignored shutdown")
	}
}

func TestStrongETagSyntax(t *testing.T) {
	for _, value := range []string{"plain", `W/"weak"`, `"embedded"quote"`, "\"space value\"", "\"tab\tvalue\""} {
		if strongETag(value) != "" {
			t.Fatalf("not a strong entity tag: %q", value)
		}
	}
}
