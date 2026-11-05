package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestImageRequestTraceOnlyPersistsSafeTransportDiagnostics(t *testing.T) {
	s := submissionService(t)
	trace, err := s.beginUsage(testWorkflowContext(), "image", "图片", "gpt-image-2", "wf", "node", "")
	if err != nil {
		t.Fatal(err)
	}
	ctx := withImageRequestTrace(context.Background(), trace)
	contract.ReportImageTaskRequestRetry(ctx, contract.ImageTaskRequestEvent{
		Phase: "submit", Attempt: 2, Reason: "timeout", BodyBytes: 38572691,
		Elapsed: 60 * time.Second, RetryDelay: 8 * time.Second,
	})
	contract.ReportImageTaskRequestRetry(ctx, contract.ImageTaskRequestEvent{
		Phase: "poll", Attempt: 3, HTTPStatus: 522,
		Reason:  "https://private.example/path?key=private-key data:image/png;base64,private-image private-prompt",
		Elapsed: 5 * time.Second, RetryDelay: 16 * time.Second,
	})
	record, err := s.usage.Get(context.Background(), trace.r.ID)
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(record)
	text := string(encoded)
	for _, secret := range []string{"private.example", "private-key", "private-image", "private-prompt"} {
		if strings.Contains(text, secret) {
			t.Fatalf("transport observer leaked %s", secret)
		}
	}
	for _, detail := range []string{"提交第 2 次", "38572691 字节", "请求尚未完整写出", "60.0 秒", "8.0 秒后", "查询第 3 次", "HTTP 522"} {
		if !strings.Contains(text, detail) {
			t.Fatalf("missing transport diagnostic %q", detail)
		}
	}
	if record.Status != "queued" || record.Error != "" || record.Usage != nil {
		t.Fatal("diagnostic event changed generation status or billing", record)
	}
}

func TestImageRequestTraceWriteFailureDoesNotCancelRequest(t *testing.T) {
	s := submissionService(t)
	trace, err := s.beginUsage(testWorkflowContext(), "image", "图片", "gpt-image-2", "wf", "node", "")
	if err != nil {
		t.Fatal(err)
	}
	trace.r.ID = "invalid/usage/id" // Force a local diagnostic persistence failure.
	ctx := withImageRequestTrace(context.Background(), trace)
	contract.ReportImageTaskRequestRetry(ctx, contract.ImageTaskRequestEvent{Phase: "submit", Attempt: 1, Reason: "timeout"})
	if ctx.Err() != nil || trace.r.Status != "queued" || trace.r.Error != "" || trace.r.Usage != nil {
		t.Fatal("diagnostic persistence failure affected request", ctx.Err(), trace.r)
	}
	contract.ReportImageTaskRequestRetry(withImageRequestTrace(context.Background(), nil), contract.ImageTaskRequestEvent{Phase: "submit", Attempt: 1, Reason: "timeout"})
}
