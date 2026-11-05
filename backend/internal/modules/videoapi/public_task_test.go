package videoapi

import (
	"backend/internal/pkg/publicerr"
	"testing"
)

func TestHistoricalTaskErrorProjection(t *testing.T) {
	raw := "喵呜任务 remote-id 查询失败 https://private.example private-key"
	for _, code := range []string{"processing_interrupted", "task_interrupted", "result_unavailable"} {
		original := Task{ID: "site-task", Status: "interrupted", Error: &TaskError{Code: code, Message: raw}}
		out := publicTask(original)
		if out.Error.Message != publicerr.Uncertain || out.ID != original.ID || out.Status != original.Status || original.Error.Message != raw {
			t.Fatal("unsafe or mutated history", out)
		}
	}
	for _, code := range []string{"invalid_request", "model_unavailable", "service_unavailable", "task_interrupted"} {
		original := &Error{Code: code, Message: raw, Status: 502}
		out := safeError(original)
		if out.Message == raw || out.Status != original.Status || original.Message != raw {
			t.Fatal("unsafe or mutated bridge error", out)
		}
	}
}
