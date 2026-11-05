package contract

import (
	"context"
)

// ImageTaskSubmission is private, durable retry state. Body and Credential must
// never be returned in workflow DTOs or usage logs. Every retry uses the same
// provider, body and idempotency key; once TaskID is known, only GET is needed.
type ImageTaskSubmission struct {
	Base           string `json:"base"`
	Credential     string `json:"credential"`
	IdempotencyKey string `json:"idempotencyKey"`
	Body           []byte `json:"body"`
	TaskID         string `json:"taskId,omitempty"`
}

type imageTaskRecorderKey struct{}
type ImageTaskRecorder func(ImageTaskSubmission) error

func WithImageTaskRecorder(ctx context.Context, record ImageTaskRecorder) context.Context {
	return context.WithValue(ctx, imageTaskRecorderKey{}, record)
}

func CheckpointImageTask(ctx context.Context, source ImageTaskSubmission) (bool, error) {
	if record, ok := ctx.Value(imageTaskRecorderKey{}).(ImageTaskRecorder); ok {
		return true, record(source)
	}
	return false, nil
}

// ImageTaskPendingError means the upstream outcome is not known to have failed.
// The application retains the submission checkpoint and wallet reservation.
type ImageTaskPendingError struct{ Err error }

func (e *ImageTaskPendingError) Error() string {
	if e.Err != nil {
		return e.Err.Error()
	}
	return "图片任务结果待确认，将继续查询原任务"
}
func (e *ImageTaskPendingError) Unwrap() error { return e.Err }

// ImageTaskTerminalError is reserved for a definitive upstream failure or an
// initial submission known not to have been accepted. Local I/O, timeouts and
// failed status queries must never use it.
type ImageTaskTerminalError struct{ Err error }

func (e *ImageTaskTerminalError) Error() string {
	if e.Err != nil {
		return e.Err.Error()
	}
	return "上游图片任务已明确失败"
}
func (e *ImageTaskTerminalError) Unwrap() error { return e.Err }
