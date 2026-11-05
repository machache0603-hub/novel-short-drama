package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/filedownload"
	"backend/internal/pkg/meter"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func downloadPNG(t *testing.T) []byte {
	t.Helper()
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 8, 8))); err != nil {
		t.Fatal(err)
	}
	return data.Bytes()
}

func TestImageDownloadRefreshesExpiredSignatureWithoutSubmissionOrBilling(t *testing.T) {
	for _, fallback := range []bool{false, true} {
		t.Run(fmt.Sprint(fallback), func(t *testing.T) {
			g, _ := New("https://images.example.com", "private-key")
			g.downloadWait = func(context.Context, time.Duration) error { return nil }
			original := g.base + "/api/v1/image-content/imgtask_paid/0.png?signature=expired"
			freshURL := g.base + "/api/v1/image-content/imgtask_paid/0.png?signature=new%2Bsignature"
			if fallback {
				freshURL = original
			}
			data := downloadPNG(t)
			calls := 0
			g.client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer private-key" {
					t.Fatal("recovery resubmitted or lost auth")
				}
				switch calls {
				case 1:
					if r.URL.RawQuery != "signature=expired" || r.Header.Get("User-Agent") != "Mozilla/5.0" {
						t.Fatal("wrong original download")
					}
					return &http.Response{StatusCode: 403, Body: io.NopCloser(strings.NewReader(""))}, nil
				case 2:
					if r.URL.Path != "/api/v1/image-tasks/imgtask_paid" {
						t.Fatal("not querying original task")
					}
					body, _ := json.Marshal(map[string]any{"task_id": "imgtask_paid", "status": "succeeded", "result": map[string]any{"data": []map[string]string{{"url": freshURL}}}})
					return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(body))}, nil
				case 3:
					if fallback {
						if r.URL.Path != "/api/v1/image-tasks/imgtask_paid/files/0.png" || r.URL.RawQuery != "" {
							t.Fatal("invalid documented fallback")
						}
					} else if r.URL.String() != freshURL {
						t.Fatal("fresh signature was changed")
					}
					return &http.Response{StatusCode: 200, ContentLength: int64(len(data)), Body: io.NopCloser(bytes.NewReader(data))}, nil
				default:
					t.Fatal("unbounded recovery requests")
					return nil, nil
				}
			})
			ctx := meter.WithObserver(context.Background(), func(meter.Usage) error { t.Fatal("download emitted a new billing receipt"); return nil })
			out, err := g.Download(ctx, contract.ImageDeliverySource{TaskID: "imgtask_paid", URL: original})
			if err != nil || !bytes.Equal(out.Data, data) || calls != 3 {
				t.Fatal("failed safe signature recovery", err, calls)
			}
		})
	}
}

func TestImageDownloadRefreshedTaskMustBeSameSucceededTaskAndOrigin(t *testing.T) {
	for _, kind := range []string{"other-task", "other-origin", "other-file-task", "expired", "failed", "queued", "running", "storage-failed"} {
		t.Run(kind, func(t *testing.T) {
			g, _ := New("https://images.example.com", "private-key")
			g.downloadWait = func(context.Context, time.Duration) error { return nil }
			calls := 0
			g.client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != "GET" || calls > 2 || r.URL.Host != "images.example.com" {
					t.Fatal("unsafe recovery request")
				}
				if calls == 1 {
					return &http.Response{StatusCode: 410, Body: io.NopCloser(strings.NewReader(""))}, nil
				}
				id, status, resultURL := "imgtask_paid", "succeeded", g.base+"/api/v1/image-content/imgtask_paid/0.png?token=private-signature"
				switch kind {
				case "other-task":
					id = "imgtask_other"
				case "other-origin":
					resultURL = "https://attacker.example.com/api/v1/image-content/imgtask_paid/0.png"
				case "other-file-task":
					resultURL = g.base + "/api/v1/image-content/imgtask_other/0.png"
				case "expired", "failed", "queued", "running":
					status = kind
				case "storage-failed":
					status = "succeeded_storage_failed"
				}
				body, _ := json.Marshal(map[string]any{"task_id": id, "status": status, "result": map[string]any{"data": []map[string]string{{"url": resultURL}}}})
				return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(body))}, nil
			})
			_, err := g.Download(context.Background(), contract.ImageDeliverySource{TaskID: "imgtask_paid", URL: g.base + "/api/v1/image-content/imgtask_paid/0.png?token=old-signature"})
			var failure *filedownload.Error
			if !errors.As(err, &failure) || calls != 2 || strings.Contains(err.Error(), "signature") || strings.Contains(err.Error(), "private-key") {
				t.Fatal("unsafe refresh handling", err, calls)
			}
			if kind == "queued" || kind == "running" {
				if failure.RetryDelay() != 0 {
					t.Fatal("nonterminal task must remain on short retry")
				}
			} else if failure.RetryDelay() < 15*time.Minute {
				t.Fatal("unrecoverable response did not slow retries")
			}
		})
	}
}

func TestImageDownloadRejectsTruncatedImageDespiteSuccessfulHTTP(t *testing.T) {
	g, _ := New("https://images.example.com", "private-key")
	g.client.Transport = testTransport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(downloadPNG(t)[:33]))}, nil
	})
	if _, err := g.Download(context.Background(), contract.ImageDeliverySource{TaskID: "imgtask_paid", URL: g.base + "/api/v1/image-content/imgtask_paid/0.png"}); err == nil {
		t.Fatal("header-only PNG became completed asset")
	}
}

func TestCompletedImageWithDelayedFileKeepsShortRetry(t *testing.T) {
	for _, status := range []int{403, 404, 410} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			g, _ := New("https://images.example.com", "private-key")
			original := g.base + "/api/v1/image-content/imgtask_paid/0.png?signature=old"
			calls := 0
			g.client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				if r.Method != http.MethodGet || calls > 3 {
					t.Fatal("recovery must only make bounded GET requests")
				}
				if calls == 2 {
					body, _ := json.Marshal(map[string]any{"task_id": "imgtask_paid", "status": "succeeded", "result": map[string]any{"data": []map[string]string{{"url": original}}}})
					return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(body))}, nil
				}
				return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(""))}, nil
			})
			_, err := g.Download(context.Background(), contract.ImageDeliverySource{TaskID: "imgtask_paid", URL: original})
			var failure *filedownload.Error
			if !errors.As(err, &failure) || calls != 3 || failure.RetryDelay() != 0 {
				t.Fatal("completed task with delayed file must retry responsively", err, calls)
			}
		})
	}
}
