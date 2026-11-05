package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/filedownload"
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestDurableRangeDownloadRefreshAndInvalidImageCache(t *testing.T) {
	cache, err := filedownload.NewCache(t.TempDir(), "paid-image")
	if err != nil {
		t.Fatal(err)
	}
	defer cache.Close()
	ctx := filedownload.WithCache(context.Background(), cache)
	g, _ := New("https://images.example.com", "private-key")
	g.downloadWait = func(context.Context, time.Duration) error { return nil }
	original := g.base + "/api/v1/image-content/imgtask_paid/0.png?signature=expired"
	fresh := g.base + "/api/v1/image-content/imgtask_paid/0.png?signature=new"
	content := []byte("invalid-image")
	calls := 0
	queries := 0
	g.client.Transport = testTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer private-key" {
			t.Error("unsafe recovery request")
		}
		if strings.HasSuffix(r.URL.Path, "/image-tasks/imgtask_paid") {
			queries++
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(fmt.Sprintf(`{"task_id":"imgtask_paid","status":"succeeded","result":{"data":[{"url":%q}]}}`, fresh)))}, nil
		}
		if r.URL.RawQuery == "signature=expired" {
			return &http.Response{StatusCode: 403, Body: io.NopCloser(strings.NewReader(""))}, nil
		}
		if r.Header.Get("Range") == "" {
			t.Error("durable download did not use range")
		}
		return &http.Response{StatusCode: 206, ContentLength: int64(len(content)), Header: http.Header{"Content-Range": {fmt.Sprintf("bytes 0-%d/%d", len(content)-1, len(content))}, "Etag": {`"same-task"`}}, Body: io.NopCloser(bytes.NewReader(content))}, nil
	})
	if _, err := g.Download(ctx, contract.ImageDeliverySource{TaskID: "imgtask_paid", URL: original}); err == nil {
		t.Fatal("invalid image accepted")
	}
	content = downloadPNG(t)
	out, err := g.Download(ctx, contract.ImageDeliverySource{TaskID: "imgtask_paid", URL: original})
	if err != nil || !bytes.Equal(out.Data, content) || queries != 2 || calls != 6 {
		t.Fatal("invalid complete cache stuck or signature refresh broken", err, queries, calls)
	}
}
