// Package filedownload retrieves an existing immutable file with bounded GET
// retries. Callers validate the allowed origin/path and supply a guarded client.
package filedownload

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const Timeout = 630 * time.Second
const MaxBytes int64 = 64 << 20

// Error intentionally excludes raw URLs, transport errors and response bodies.
type Error struct {
	Code       string
	Status     int
	Bytes      int
	Permanent  bool
	RetryAfter time.Duration
}

func (e *Error) Error() string {
	text := "成品下载" + e.Code
	if e.Status != 0 {
		text += fmt.Sprintf(" (HTTP %d)", e.Status)
	}
	if e.Bytes > 0 {
		text += fmt.Sprintf("，已接收 %d 字节", e.Bytes)
	}
	return text
}

// RetryDelay lets durable delivery slow down permanent errors without marking
// a paid generation failed or dropping its recovery checkpoint.
func (e *Error) RetryDelay() time.Duration {
	if e.Permanent {
		return max(15*time.Minute, e.RetryAfter)
	}
	return e.RetryAfter
}

// Client separates file-transfer deadlines from submission/polling deadlines.
// The supplied guarded transport (including DNS checks) is retained, and
// redirects are rejected even if a test or caller supplied a permissive client.
func Client(api *http.Client) *http.Client {
	c := *api
	c.Timeout = Timeout
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	if transport, ok := api.Transport.(*http.Transport); ok {
		clone := transport.Clone()
		clone.ResponseHeaderTimeout = 90 * time.Second
		clone.MaxIdleConnsPerHost = max(clone.MaxIdleConnsPerHost, segmentWorkers)
		c.Transport = clone
	}
	return &c
}

type WaitFunc func(context.Context, time.Duration) error

func Wait(ctx context.Context, delay time.Duration) error {
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func retryAfter(value string) time.Duration {
	if seconds, err := strconv.Atoi(value); err == nil && seconds >= 0 {
		return min(time.Duration(min(seconds, 3600))*time.Second, time.Hour)
	}
	if deadline, err := http.ParseTime(value); err == nil {
		return min(max(time.Until(deadline), 0), time.Hour)
	}
	return 0
}

func strongETag(value string) string {
	value = strings.TrimSpace(value)
	if len(value) < 2 || value[0] != '"' || value[len(value)-1] != '"' || strings.ContainsAny(value, "\r\n") {
		return ""
	}
	for _, c := range []byte(value[1 : len(value)-1]) {
		if c < 0x21 || c == '"' || c == 0x7f {
			return ""
		}
	}
	return value
}

func contentRange(value string) (start, end, total int64, ok bool) {
	parts := strings.Split(strings.TrimPrefix(value, "bytes "), "/")
	if !strings.HasPrefix(value, "bytes ") || len(parts) != 2 {
		return
	}
	span := strings.Split(parts[0], "-")
	if len(span) != 2 {
		return
	}
	for _, number := range []string{span[0], span[1], parts[1]} {
		if number == "" || strings.IndexFunc(number, func(r rune) bool { return r < '0' || r > '9' }) >= 0 {
			return
		}
	}
	var err error
	if start, err = strconv.ParseInt(span[0], 10, 64); err != nil {
		return
	}
	if end, err = strconv.ParseInt(span[1], 10, 64); err != nil {
		return
	}
	if total, err = strconv.ParseInt(parts[1], 10, 64); err != nil {
		return
	}
	ok = start >= 0 && end >= start && total > end && total <= MaxBytes
	return
}

func networkError(err error, received int) *Error {
	code := "网络连接中断"
	var network net.Error
	if errors.Is(err, context.DeadlineExceeded) || errors.As(err, &network) && network.Timeout() {
		code = "等待超时"
	} else if errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, io.EOF) {
		code = "文件读取中断"
	}
	return &Error{Code: code, Bytes: received}
}

// Get tries at most three serialized GETs. Partial data is reused only with a
// strong entity tag and an exact matching Content-Range. No submission occurs.
func Get(ctx context.Context, client *http.Client, rawURL string, headers http.Header, wait WaitFunc) ([]byte, error) {
	if wait == nil {
		wait = Wait
	}
	var data []byte
	var etag string
	total := int64(-1)
	var last *Error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			if err := wait(ctx, max(time.Duration(attempt)*time.Second, last.RetryAfter)); err != nil {
				return nil, networkError(err, len(data))
			}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
		if err != nil {
			return nil, &Error{Code: "地址无效", Permanent: true}
		}
		req.Header = headers.Clone()
		if req.Header == nil {
			req.Header = make(http.Header)
		}
		req.Header.Set("Accept-Encoding", "identity")
		// The provider documents a browser-style user agent for its WAF. No
		// browser cookies or session credentials are forwarded by the downloader.
		req.Header.Set("User-Agent", "Mozilla/5.0")
		req.Header.Del("Range")
		req.Header.Del("If-Range")
		resuming := len(data) > 0 && etag != "" && total > int64(len(data))
		if resuming {
			req.Header.Set("Range", fmt.Sprintf("bytes=%d-", len(data)))
			req.Header.Set("If-Range", etag)
		}
		resp, err := client.Do(req)
		if err != nil {
			last = networkError(err, len(data))
			if ctx.Err() != nil {
				return nil, last
			}
			continue
		}
		if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
			resp.Body.Close()
			last = &Error{Code: "服务响应异常", Status: resp.StatusCode, Bytes: len(data), RetryAfter: retryAfter(resp.Header.Get("Retry-After"))}
			if resp.StatusCode == http.StatusRequestedRangeNotSatisfiable && resuming {
				data, etag, total = nil, "", -1
				continue
			}
			transient := resp.StatusCode == 408 || resp.StatusCode == 429 || resp.StatusCode == 500 || resp.StatusCode == 502 || resp.StatusCode == 503 || resp.StatusCode == 504
			if !transient || last.RetryAfter > 30*time.Second {
				// Missing files and rejected signatures can lag task completion.
				// Only known authorization failures and disallowed redirects get
				// a long cooldown; the task driver may first refresh the file URL.
				last.Permanent = resp.StatusCode == http.StatusUnauthorized || (resp.StatusCode >= 300 && resp.StatusCode < 400)
				return nil, last
			}
			continue
		}
		if encoding := resp.Header.Get("Content-Encoding"); encoding != "" && !strings.EqualFold(encoding, "identity") {
			resp.Body.Close()
			return nil, &Error{Code: "返回了不支持的压缩传输", Permanent: true}
		}
		// A 200 response ignores Range (or changed entity). Replace all partial
		// bytes; never append a second copy of the complete file.
		expected := resp.ContentLength
		if resp.StatusCode == http.StatusOK {
			data, etag, total = nil, strongETag(resp.Header.Get("ETag")), resp.ContentLength
			if total == 0 && resp.Header.Get("Content-Length") == "" {
				total, expected = -1, -1 // synthetic responses and unknown-length bodies
			}
		} else {
			start, end, size, valid := contentRange(resp.Header.Get("Content-Range"))
			if !resuming || !valid || start != int64(len(data)) || size != total || strongETag(resp.Header.Get("ETag")) != etag || (resp.ContentLength > 0 && resp.ContentLength != end-start+1) {
				resp.Body.Close()
				data, etag, total = nil, "", -1
				last = &Error{Code: "断点续传校验不匹配，已丢弃片段"}
				continue
			}
			expected = end - start + 1
		}
		if total > MaxBytes || expected > MaxBytes-int64(len(data)) {
			resp.Body.Close()
			return nil, &Error{Code: "超过 64MB", Permanent: true}
		}
		part, readErr := io.ReadAll(io.LimitReader(resp.Body, MaxBytes-int64(len(data))+1))
		resp.Body.Close()
		if int64(len(data)+len(part)) > MaxBytes {
			return nil, &Error{Code: "超过 64MB", Permanent: true}
		}
		if expected >= 0 && int64(len(part)) > expected {
			data, etag, total = nil, "", -1
			last = &Error{Code: "文件长度不匹配"}
			continue
		}
		data = append(data, part...)
		if readErr == nil && expected >= 0 && int64(len(part)) != expected {
			readErr = io.ErrUnexpectedEOF
		}
		if readErr == nil && (total < 0 || int64(len(data)) == total) {
			if len(data) == 0 {
				return nil, &Error{Code: "文件为空"}
			}
			return data, nil
		}
		if readErr == nil {
			readErr = io.ErrUnexpectedEOF
		}
		last = networkError(readErr, len(data))
		if etag == "" || total <= 0 || int64(len(data)) >= total {
			data, etag, total = nil, "", -1
		}
		if ctx.Err() != nil {
			return nil, last
		}
	}
	return nil, last
}
