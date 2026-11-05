package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Request retries stay inside this protocol and retain the exact serialized
// body and Idempotency-Key. They must never enable cross-provider failover.
type requestFailure struct {
	err       error
	temporary bool
	after     time.Duration
	status    int
	reason    string
	written   bool
}

func (e *requestFailure) Error() string { return e.err.Error() }
func (e *requestFailure) Unwrap() error { return e.err }

type pendingFailure struct {
	err   error
	after time.Duration
}

func (e *pendingFailure) Error() string             { return e.err.Error() }
func (e *pendingFailure) Unwrap() error             { return e.err }
func (e *pendingFailure) RetryDelay() time.Duration { return e.after }

type uncertainSubmission struct{ err error }

func (e *uncertainSubmission) Error() string { return e.err.Error() }
func (e *uncertainSubmission) Unwrap() error { return e.err }

func definitiveSubmissionFailure(err error) bool {
	var failure *requestFailure
	if !errors.As(err, &failure) {
		return false
	}
	switch failure.status {
	case http.StatusRequestEntityTooLarge:
		return failure.after <= 0
	case 400, 401, 403, 404, 422:
		return true
	default:
		return false
	}
}

func temporaryNetwork(err error) bool {
	if errors.Is(err, context.Canceled) {
		return false
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return true
	}
	var n net.Error
	if errors.As(err, &n) && (n.Timeout() || n.Temporary()) {
		return true
	}
	var op *net.OpError
	return errors.As(err, &op)
}

// Diagnostic categories are fixed strings, never err.Error(): net errors may
// contain the request URL, signed query parameters, or provider credentials.
func networkFailureReason(err error) string {
	var network net.Error
	if errors.Is(err, context.DeadlineExceeded) || errors.As(err, &network) && network.Timeout() {
		return "timeout"
	}
	var dns *net.DNSError
	if errors.Is(err, netguard.ErrDNS) || errors.As(err, &dns) {
		return "dns"
	}
	var op *net.OpError
	if errors.As(err, &op) {
		return "connection"
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return "response_read"
	}
	return "network_error"
}

func retryAfter(header string) time.Duration {
	if seconds, err := strconv.ParseInt(strings.TrimSpace(header), 10, 32); err == nil && seconds > 0 {
		return time.Duration(seconds) * time.Second
	}
	if when, err := http.ParseTime(header); err == nil {
		return max(0, time.Until(when))
	}
	return 0
}

func (g *Generator) requestRetryDelay(attempt int, after time.Duration) time.Duration {
	delay := g.interval
	if delay <= 0 {
		delay = 4 * time.Second
	}
	for i := 1; i < attempt && delay < time.Minute; i++ {
		delay = min(delay*2, time.Minute)
	}
	return max(delay, after)
}

func (g *Generator) waitRetry(ctx context.Context, attempt int, after time.Duration) error {
	timer := time.NewTimer(g.requestRetryDelay(attempt, after))
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func (g *Generator) requestWithRetry(ctx context.Context, method, path string, body []byte, key string) (taskResponse, error) {
	for attempt := 1; ; attempt++ {
		started := time.Now()
		result, err := g.request(ctx, method, path, body, key)
		if err == nil {
			return result, nil
		}
		var failure *requestFailure
		if !errors.As(err, &failure) || !failure.temporary || ctx.Err() != nil {
			if method == http.MethodPost && attempt > 1 {
				err = &uncertainSubmission{err: err}
			}
			return result, err
		}
		phase := "poll"
		if method == http.MethodPost {
			phase = "submit"
		}
		contract.ReportImageTaskRequestRetry(ctx, contract.ImageTaskRequestEvent{
			Phase: phase, Attempt: attempt, HTTPStatus: failure.status, Reason: failure.reason,
			RetryDelay: g.requestRetryDelay(attempt, failure.after), Elapsed: time.Since(started),
			BodyBytes: len(body), RequestWritten: failure.written,
		})
		if waitErr := g.waitRetry(ctx, attempt, failure.after); waitErr != nil {
			if method == http.MethodPost && attempt > 1 {
				err = &uncertainSubmission{err: err}
			}
			return result, err
		}
	}
}
