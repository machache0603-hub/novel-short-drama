package filedownload

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const segmentWorkers = 4
const segmentTimeout = 60 * time.Second
const probeSize int64 = 64 << 10

// Shared across deliveries, users and providers. Generation concurrency remains
// independent; downloads cannot create unlimited additional upstream connections.
var segmentConnections = make(chan struct{}, 12)
var errChangedFile = errors.New("original image representation changed")

func reserveDownload(ctx context.Context) (func(), error) {
	select {
	case segmentConnections <- struct{}{}:
		return func() { <-segmentConnections }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func rangeRequest(ctx context.Context, client *http.Client, rawURL string, headers http.Header, start, end int64, etag string) (*http.Response, func(), error) {
	release, err := reserveDownload(ctx)
	if err != nil {
		return nil, func() {}, networkError(err, 0)
	}
	requestCtx, cancel := context.WithTimeout(ctx, segmentTimeout)
	close := func() { cancel(); release() }
	req, err := http.NewRequestWithContext(requestCtx, http.MethodGet, rawURL, nil)
	if err != nil {
		close()
		return nil, func() {}, &Error{Code: "地址无效", Permanent: true}
	}
	req.Header = headers.Clone()
	if req.Header == nil {
		req.Header = make(http.Header)
	}
	req.Header.Set("Accept-Encoding", "identity")
	req.Header.Set("User-Agent", "Mozilla/5.0")
	req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, end))
	req.Header.Del("If-Range")
	if etag != "" {
		req.Header.Set("If-Range", etag)
	}
	resp, err := client.Do(req)
	if err != nil {
		close()
		return nil, func() {}, networkError(err, 0)
	}
	return resp, func() { resp.Body.Close(); close() }, nil
}

func responseFailure(resp *http.Response) *Error {
	return &Error{Code: "服务响应异常", Status: resp.StatusCode, RetryAfter: retryAfter(resp.Header.Get("Retry-After")), Permanent: resp.StatusCode == 401 || (resp.StatusCode >= 300 && resp.StatusCode < 400)}
}

func segmentRetry(err error) bool {
	var e *Error
	if !errors.As(err, &e) || e.Permanent {
		return false
	}
	if e.Status == 429 || e.RetryAfter > 30*time.Second {
		return false
	}
	return e.Status == 0 || e.Status == 408 || e.Status == 500 || e.Status == 502 || e.Status == 503 || e.Status == 504
}

func retrySegment(ctx context.Context, wait WaitFunc, attempt int, err error) error {
	var e *Error
	delay := time.Duration(attempt) * time.Second
	if errors.As(err, &e) {
		delay = max(delay, e.RetryAfter)
	}
	if err := wait(ctx, delay); err != nil {
		return networkError(err, 0)
	}
	return nil
}

// GetResumable uses a delivery-bound private cache. A 64KiB GET probe (not HEAD)
// proves Range support and a strong validator before any parallel assembly.
// Unsupported servers keep the existing whole-file downloader and its checks.
func GetResumable(ctx context.Context, client *http.Client, rawURL string, headers http.Header, wait WaitFunc) ([]byte, error) {
	if err := ctx.Err(); err != nil {
		return nil, networkError(err, 0)
	}
	cache, _ := ctx.Value(cacheContextKey{}).(*Cache)
	if cache == nil {
		return Get(ctx, client, rawURL, headers, wait)
	}
	if wait == nil {
		wait = Wait
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, &Error{Code: "地址无效", Permanent: true}
	}
	resource := fmt.Sprintf("%x", sha256.Sum256([]byte(u.Scheme+"://"+u.Host+u.EscapedPath())))
	if result := cache.completed(resource); result != nil {
		return result, nil
	}
	var manifest cacheManifest
	var probe []byte
	var last error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			if err := retrySegment(ctx, wait, attempt, last); err != nil {
				return nil, err
			}
		}
		resp, close, err := rangeRequest(ctx, client, rawURL, headers, 0, probeSize-1, "")
		if err != nil {
			last = err
			if !segmentRetry(err) {
				return nil, err
			}
			continue
		}
		if resp.StatusCode == 200 || resp.StatusCode == 416 {
			close()
			return wholeFileFallback(ctx, cache, client, rawURL, headers, wait)
		}
		if resp.StatusCode != 206 {
			last = responseFailure(resp)
			close()
			if !segmentRetry(last) {
				return nil, last
			}
			continue
		}
		start, end, total, valid := contentRange(resp.Header.Get("Content-Range"))
		tag := strongETag(resp.Header.Get("ETag"))
		if total > MaxBytes {
			close()
			return nil, &Error{Code: "超过 64MB", Permanent: true}
		}
		if !valid || start != 0 || end != min(total, probeSize)-1 || (resp.ContentLength >= 0 && resp.ContentLength != end+1) {
			close()
			return nil, &Error{Code: "分段探测范围无效"}
		}
		if encoding := resp.Header.Get("Content-Encoding"); encoding != "" && !strings.EqualFold(encoding, "identity") {
			close()
			return nil, &Error{Code: "返回了不支持的压缩传输", Permanent: true}
		}
		if tag == "" {
			close()
			return wholeFileFallback(ctx, cache, client, rawURL, headers, wait)
		}
		manifest = cacheManifest{Version: 1, Resource: resource, ETag: tag, Size: total}
		probe, err = io.ReadAll(io.LimitReader(resp.Body, end+2))
		close()
		if int64(len(probe)) > end+1 {
			return nil, &Error{Code: "分段探测长度不匹配"}
		}
		if err == nil && int64(len(probe)) == end+1 {
			last = nil
			break
		}
		if err == nil {
			err = io.ErrUnexpectedEOF
		}
		last = networkError(err, len(probe))
	}
	if last != nil {
		return nil, last
	}
	if err := cache.prepare(manifest); err != nil {
		return nil, &Error{Code: "断点缓存暂不可写"}
	}
	first, err := cache.readPart(0, min(segmentSize, manifest.Size))
	if err != nil {
		return nil, &Error{Code: "断点缓存暂不可读"}
	}
	if len(first) < len(probe) {
		if err := cache.savePart(0, probe); err != nil {
			return nil, &Error{Code: "断点缓存暂不可写"}
		}
	}
	workerCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	count := int((manifest.Size + segmentSize - 1) / segmentSize)
	var mu sync.Mutex
	next := 0
	var firstErr error
	var cooldown time.Duration
	var wg sync.WaitGroup
	for range min(segmentWorkers, count) {
		wg.Go(func() {
			for workerCtx.Err() == nil {
				mu.Lock()
				index := next
				next++
				mu.Unlock()
				if index >= count {
					return
				}
				err := downloadSegment(workerCtx, cache, client, rawURL, headers, wait, manifest, index)
				if err != nil {
					mu.Lock()
					var failure *Error
					if errors.As(err, &failure) {
						cooldown = max(cooldown, failure.RetryAfter)
					}
					if firstErr == nil || errors.Is(err, errChangedFile) {
						firstErr = err
					}
					mu.Unlock()
					cancel()
					return
				}
			}
		})
	}
	wg.Wait()
	if errors.Is(firstErr, errChangedFile) {
		if err := cache.Clear(); err != nil {
			return nil, &Error{Code: "断点缓存暂不可清理"}
		}
		return nil, &Error{Code: "原文件已变化，已清除旧片段", RetryAfter: cooldown}
	}
	if firstErr != nil {
		var failure *Error
		if errors.As(firstErr, &failure) {
			copied := *failure
			copied.RetryAfter = max(copied.RetryAfter, cooldown)
			return nil, &copied
		}
		return nil, firstErr
	}
	if ctx.Err() != nil {
		return nil, networkError(ctx.Err(), 0)
	}
	result := make([]byte, 0, manifest.Size)
	for index := 0; index < count; index++ {
		size := min(segmentSize, manifest.Size-int64(index)*segmentSize)
		part, err := cache.readPart(index, size)
		if err != nil || int64(len(part)) != size {
			return nil, &Error{Code: "断点片段不完整，将重取缺失部分"}
		}
		result = append(result, part...)
	}
	return result, nil
}

func wholeFileFallback(ctx context.Context, cache *Cache, client *http.Client, rawURL string, headers http.Header, wait WaitFunc) ([]byte, error) {
	if err := cache.Clear(); err != nil {
		return nil, &Error{Code: "断点缓存暂不可清理"}
	}
	release, err := reserveDownload(ctx)
	if err != nil {
		return nil, networkError(err, 0)
	}
	defer release()
	return Get(ctx, client, rawURL, headers, wait)
}

func downloadSegment(ctx context.Context, cache *Cache, client *http.Client, rawURL string, headers http.Header, wait WaitFunc, manifest cacheManifest, index int) error {
	offset := int64(index) * segmentSize
	size := min(segmentSize, manifest.Size-offset)
	part, err := cache.readPart(index, size)
	if err != nil {
		return &Error{Code: "断点缓存暂不可读"}
	}
	var last error
	for attempt := 0; attempt < 3; attempt++ {
		if int64(len(part)) == size {
			return nil
		}
		if attempt > 0 {
			if err := retrySegment(ctx, wait, attempt, last); err != nil {
				return err
			}
		}
		start, end := offset+int64(len(part)), offset+size-1
		resp, close, err := rangeRequest(ctx, client, rawURL, headers, start, end, manifest.ETag)
		if err != nil {
			last = err
			if !segmentRetry(err) {
				return err
			}
			continue
		}
		if resp.StatusCode == 200 || resp.StatusCode == 416 {
			close()
			return errChangedFile
		}
		if resp.StatusCode != 206 {
			last = responseFailure(resp)
			close()
			if !segmentRetry(last) {
				return last
			}
			continue
		}
		a, b, total, valid := contentRange(resp.Header.Get("Content-Range"))
		if !valid || a != start || b != end || total != manifest.Size || strongETag(resp.Header.Get("ETag")) != manifest.ETag || (resp.ContentLength >= 0 && resp.ContentLength != end-start+1) {
			close()
			return errChangedFile
		}
		if encoding := resp.Header.Get("Content-Encoding"); encoding != "" && !strings.EqualFold(encoding, "identity") {
			close()
			return &Error{Code: "返回了不支持的压缩传输", Permanent: true}
		}
		data, readErr := io.ReadAll(io.LimitReader(resp.Body, end-start+2))
		close()
		if int64(len(data)) > end-start+1 {
			return errChangedFile
		}
		if len(data) > 0 {
			part = append(part, data...)
			if err := cache.savePart(index, part); err != nil {
				return &Error{Code: "断点缓存暂不可写"}
			}
		}
		if int64(len(part)) == size && readErr == nil {
			return nil
		}
		if readErr == nil {
			readErr = io.ErrUnexpectedEOF
		}
		last = networkError(readErr, len(part))
	}
	return last
}
