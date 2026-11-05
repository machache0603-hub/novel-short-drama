package contract

import (
	"context"
)

// Private delivery data; never include it in HTTP workflow responses.
type ImageDeliverySource struct {
	Protocol   string `json:"protocol"`
	Base       string `json:"base,omitempty"`
	TaskID     string `json:"taskId,omitempty"`
	URL        string `json:"url,omitempty"`
	Inline     string `json:"inline,omitempty"`
	Credential string `json:"credential,omitempty"`
}
type imageDeliveryRecorderKey struct{}
type ImageDeliveryRecorder func(ImageDeliverySource) error

func WithImageDeliveryRecorder(ctx context.Context, record ImageDeliveryRecorder) context.Context {
	return context.WithValue(ctx, imageDeliveryRecorderKey{}, record)
}

// CheckpointImageDelivery hands a completed upstream result to durable local
// delivery. It never submits a generation request or changes the provider URL.
func CheckpointImageDelivery(ctx context.Context, source ImageDeliverySource) (bool, error) {
	if record, ok := ctx.Value(imageDeliveryRecorderKey{}).(ImageDeliveryRecorder); ok {
		return true, record(source)
	}
	return false, nil
}
