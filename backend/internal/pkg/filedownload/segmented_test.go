package filedownload

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func rangeResponse(t *testing.T, r *http.Request, content []byte, etag string) *http.Response {
	t.Helper()
	var start, end int64
	if _, err := fmt.Sscanf(r.Header.Get("Range"), "bytes=%d-%d", &start, &end); err != nil {
		t.Error("missing bounded range", r.Header.Get("Range"))
	}
	end = min(end, int64(len(content))-1)
	if start < 0 || start > end {
		t.Error("invalid range", start, end)
		return &http.Response{StatusCode: 416, Body: io.NopCloser(strings.NewReader(""))}
	}
	return &http.Response{StatusCode: 206, Header: http.Header{"Etag": {etag}, "Content-Range": {fmt.Sprintf("bytes %d-%d/%d", start, end, len(content))}}, ContentLength: end - start + 1, Body: io.NopCloser(bytes.NewReader(content[start : end+1]))}
}

func testCache(t *testing.T, parent, id string) *Cache {
	t.Helper()
	cache, err := NewCache(parent, id)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cache.Close() })
	return cache
}

func TestSegmentedDownloadParallelBoundAndExactOriginal(t *testing.T) {
	content := bytes.Repeat([]byte("original-image-"), 400000)
	var active, maxActive atomic.Int32
	var calls atomic.Int32
	client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		if r.Method != "GET" || r.Header.Get("Authorization") != "Bearer private" || r.Header.Get("Accept-Encoding") != "identity" {
			t.Error("wrong download request")
		}
		if r.Header.Get("If-Range") != "" {
			n := active.Add(1)
			defer active.Add(-1)
			for old := maxActive.Load(); n > old && !maxActive.CompareAndSwap(old, n); old = maxActive.Load() {
			}
			time.Sleep(10 * time.Millisecond)
			if r.Header.Get("If-Range") != `"original"` {
				t.Error("missing validator")
			}
		}
		return rangeResponse(t, r, content, `"original"`), nil
	})}
	cache := testCache(t, t.TempDir(), "delivery")
	ctx := WithCache(context.Background(), cache)
	got, err := GetResumable(ctx, client, "https://example.com/original?signature=secret", http.Header{"Authorization": {"Bearer private"}}, noWait)
	if err != nil || !bytes.Equal(got, content) {
		t.Fatal("wrong original", err, len(got))
	}
	if maxActive.Load() < 2 || maxActive.Load() > 4 {
		t.Fatal("parallel bound", maxActive.Load())
	}
	before := calls.Load()
	if got, err = GetResumable(ctx, client, "https://example.com/original?signature=rotated", nil, noWait); err != nil || !bytes.Equal(got, content) || calls.Load() != before {
		t.Fatal("complete cache was redownloaded", err)
	}
	data, err := cache.root.ReadFile("manifest.json")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(data, []byte("private")) || bytes.Contains(data, []byte("secret")) || bytes.Contains(data, []byte("example.com")) {
		t.Fatal("cache contains credentials or raw URL")
	}
}

func TestSegmentedPartialSurvivesRoundsAndRestart(t *testing.T) {
	content := bytes.Repeat([]byte("original"), 250000)
	parent := t.TempDir()
	cache := testCache(t, parent, "resume")
	var failing atomic.Bool
	failing.Store(true)
	var resumed atomic.Bool
	client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		resp := rangeResponse(t, r, content, `"fixed"`)
		if r.Header.Get("If-Range") != "" {
			var start, end int64
			fmt.Sscanf(r.Header.Get("Range"), "bytes=%d-%d", &start, &end)
			if failing.Load() {
				resp.Body = brokenReader{bytes.NewReader(content[start : start+(end-start+1)/2])}
			}
			if !failing.Load() && start%segmentSize > probeSize {
				resumed.Store(true)
			}
		}
		return resp, nil
	})}
	if _, err := GetResumable(WithCache(context.Background(), cache), client, "https://example.com/original", nil, noWait); err == nil {
		t.Fatal("expected interrupted download")
	}
	cache.Close()
	cache = testCache(t, parent, "resume")
	failing.Store(false)
	got, err := GetResumable(WithCache(context.Background(), cache), client, "https://example.com/original", nil, noWait)
	if err != nil || !bytes.Equal(got, content) || !resumed.Load() {
		t.Fatal("lost durable partial data", err, resumed.Load())
	}
}

func TestSegmentedChangedEntityAndUnsafeRangesNeverMix(t *testing.T) {
	for _, kind := range []string{"etag", "offset", "total", "length", "ignored-range", "416", "encoding"} {
		t.Run(kind, func(t *testing.T) {
			content := bytes.Repeat([]byte("old"), 400000)
			var changed atomic.Bool
			changed.Store(true)
			client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
				resp := rangeResponse(t, r, content, `"fixed"`)
				if changed.Load() && r.Header.Get("If-Range") != "" {
					switch kind {
					case "etag":
						resp.Header.Set("ETag", `"different"`)
					case "offset":
						resp.Header.Set("Content-Range", fmt.Sprintf("bytes 0-1/%d", len(content)))
					case "total":
						resp.Header.Set("Content-Range", "bytes 65536-1048575/9999999")
					case "length":
						resp.ContentLength++
					case "ignored-range":
						resp.StatusCode = 200
					case "416":
						resp.StatusCode = 416
					case "encoding":
						resp.Header.Set("Content-Encoding", "gzip")
					}
					resp.Body = unreadableBody{t}
				}
				return resp, nil
			})}
			cache := testCache(t, t.TempDir(), "changed")
			ctx := WithCache(context.Background(), cache)
			if _, err := GetResumable(ctx, client, "https://example.com/file", nil, noWait); err == nil {
				t.Fatal("unsafe representation accepted")
			}
			changed.Store(false)
			got, err := GetResumable(ctx, client, "https://example.com/file", nil, noWait)
			if err != nil || !bytes.Equal(got, content) {
				t.Fatal("cannot recover original", err)
			}
		})
	}
}

func TestSegmentedFallbackAndRateLimit(t *testing.T) {
	for _, kind := range []string{"ignored-range", "weak-etag", "416", "429", "403", "302"} {
		t.Run(kind, func(t *testing.T) {
			content := []byte("small-complete-image")
			var calls atomic.Int32
			client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
				call := calls.Add(1)
				if call == 1 {
					resp := rangeResponse(t, r, content, `W/"weak"`)
					switch kind {
					case "ignored-range":
						resp.StatusCode = 200
					case "416":
						resp.StatusCode = 416
					case "429":
						resp.StatusCode = 429
						resp.Header.Set("Retry-After", "120")
					case "403":
						resp.StatusCode = 403
					case "302":
						resp.StatusCode = 302
					}
					resp.Body = unreadableBody{t}
					return resp, nil
				}
				if r.Header.Get("Range") != "" {
					t.Error("fallback still requested ranges")
				}
				return &http.Response{StatusCode: 200, ContentLength: int64(len(content)), Body: io.NopCloser(bytes.NewReader(content))}, nil
			})}
			cache := testCache(t, t.TempDir(), "fallback")
			got, err := GetResumable(WithCache(context.Background(), cache), client, "https://example.com/file", nil, noWait)
			if kind == "429" || kind == "403" || kind == "302" {
				var e *Error
				if !errors.As(err, &e) || calls.Load() != 1 {
					t.Fatal("retried rejected download", err, calls.Load())
				}
				if kind == "429" && e.RetryAfter != 120*time.Second {
					t.Fatal("lost retry-after")
				}
			} else if err != nil || !bytes.Equal(got, content) || calls.Load() != 2 {
				t.Fatal("fallback failed", err, calls.Load())
			}
		})
	}
}

func TestSegmentedCacheCorruptionAndPrivatePermissions(t *testing.T) {
	content := bytes.Repeat([]byte("content"), 200000)
	parent := t.TempDir()
	cache := testCache(t, parent, "job/../../outside")
	client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) { return rangeResponse(t, r, content, `"fixed"`), nil })}
	ctx := WithCache(context.Background(), cache)
	if _, err := GetResumable(ctx, client, "https://example.com/file", nil, noWait); err != nil {
		t.Fatal(err)
	}
	if err := cache.root.WriteFile("part0000", []byte("corrupted"), 0600); err != nil {
		t.Fatal(err)
	}
	got, err := GetResumable(ctx, client, "https://example.com/file", nil, noWait)
	if err != nil || !bytes.Equal(got, content) {
		t.Fatal("corrupt cache not repaired", err)
	}
	if filepath.Dir(cache.path) != parent {
		t.Fatal("unconfined cache path")
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(cache.path)
		if err != nil || info.Mode().Perm() != 0700 {
			t.Fatal("cache directory is not private", err)
		}
		info, err = cache.root.Stat("part0000")
		if err != nil || info.Mode().Perm() != 0600 {
			t.Fatal("cache part is not private", err)
		}
	}
	if err := cache.Clear(); err != nil {
		t.Fatal(err)
	}
	names, err := os.ReadDir(cache.path)
	if err != nil || len(names) != 0 {
		t.Fatal("cache not cleaned", names, err)
	}
}

type stalledSegmentBody struct {
	ctx  context.Context
	data []byte
}

func (b *stalledSegmentBody) Read(p []byte) (int, error) {
	if len(b.data) > 0 {
		n := copy(p, b.data)
		b.data = b.data[n:]
		return n, nil
	}
	<-b.ctx.Done()
	return 0, b.ctx.Err()
}
func (b *stalledSegmentBody) Close() error { return nil }

func TestSegmentedCancellationPreservesPartialAndReleasesConnections(t *testing.T) {
	content := bytes.Repeat([]byte("bytes"), 100000)
	cache := testCache(t, t.TempDir(), "cancel")
	var stall atomic.Bool
	stall.Store(true)
	var resumed atomic.Bool
	client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		resp := rangeResponse(t, r, content, `"same"`)
		if r.Header.Get("If-Range") != "" {
			var start, end int64
			fmt.Sscanf(r.Header.Get("Range"), "bytes=%d-%d", &start, &end)
			if stall.Load() {
				resp.Body = &stalledSegmentBody{ctx: r.Context(), data: content[start : start+10000]}
			}
			if !stall.Load() && start > probeSize {
				resumed.Store(true)
			}
		}
		return resp, nil
	})}
	ctx, cancel := context.WithTimeout(WithCache(context.Background(), cache), 50*time.Millisecond)
	_, err := GetResumable(ctx, client, "https://example.com/file", nil, noWait)
	cancel()
	if err == nil || len(segmentConnections) != 0 {
		t.Fatal("cancel did not release download connections", err)
	}
	stall.Store(false)
	got, err := GetResumable(WithCache(context.Background(), cache), client, "https://example.com/file", nil, noWait)
	if err != nil || !bytes.Equal(got, content) || !resumed.Load() {
		t.Fatal("cancelled transfer restarted from zero", err, resumed.Load())
	}
}

func TestSegmentedGlobalConnectionLimit(t *testing.T) {
	content := bytes.Repeat([]byte("x"), 5<<20)
	gate := make(chan struct{})
	reached := make(chan struct{}, 1)
	var active, maxActive atomic.Int32
	client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("If-Range") != "" {
			n := active.Add(1)
			defer active.Add(-1)
			for old := maxActive.Load(); n > old && !maxActive.CompareAndSwap(old, n); old = maxActive.Load() {
			}
			if n == 12 {
				select {
				case reached <- struct{}{}:
				default:
				}
			}
			select {
			case <-gate:
			case <-r.Context().Done():
				return nil, r.Context().Err()
			}
		}
		return rangeResponse(t, r, content, `"fixed"`), nil
	})}
	var wg sync.WaitGroup
	for i := 0; i < 5; i++ {
		cache := testCache(t, t.TempDir(), fmt.Sprint(i))
		wg.Go(func() {
			got, err := GetResumable(WithCache(context.Background(), cache), client, "https://example.com/file", nil, noWait)
			if err != nil || sha256.Sum256(got) != sha256.Sum256(content) {
				t.Error("concurrent original mismatch", err)
			}
		})
	}
	select {
	case <-reached:
	case <-time.After(5 * time.Second):
		t.Error("did not fill global connection allowance")
	}
	close(gate)
	wg.Wait()
	if maxActive.Load() > 12 {
		t.Fatal("global bound exceeded", maxActive.Load())
	}
}

func TestSegmentedProbeRejectsOversizeBeforeReadingBody(t *testing.T) {
	client := &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 206, ContentLength: probeSize, Header: http.Header{"Content-Range": {fmt.Sprintf("bytes 0-%d/%d", probeSize-1, MaxBytes+1)}, "Etag": {`"large"`}}, Body: unreadableBody{t}}, nil
	})}
	cache := testCache(t, t.TempDir(), "large")
	_, err := GetResumable(WithCache(context.Background(), cache), client, "https://example.com/file", nil, noWait)
	var failure *Error
	if !errors.As(err, &failure) || !failure.Permanent || failure.Code != "超过 64MB" {
		t.Fatal("oversized probe was not rejected", err)
	}
}
