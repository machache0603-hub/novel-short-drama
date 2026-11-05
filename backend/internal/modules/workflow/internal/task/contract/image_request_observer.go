package contract

import (
	"context"
	"time"
)

// ImageTaskRequestEvent contains operational metadata only. Never add the
// provider URL, credentials, prompt, response text or serialized image body.
// Attempt identifies the failed request in the current retry loop, from one.
type ImageTaskRequestEvent struct {
	Phase          string
	Attempt        int
	HTTPStatus     int
	Reason         string
	RetryDelay     time.Duration
	Elapsed        time.Duration
	BodyBytes      int
	RequestWritten bool
}

type imageTaskRequestObserverKey struct{}
type ImageTaskRequestObserver func(ImageTaskRequestEvent)

func WithImageTaskRequestObserver(ctx context.Context, observer ImageTaskRequestObserver) context.Context {
	return context.WithValue(ctx, imageTaskRequestObserverKey{}, observer)
}

// A best-effort diagnostic hook: no result is returned to the retry/billing
// state machine, and callers without an observer retain identical behavior.
func ReportImageTaskRequestRetry(ctx context.Context, event ImageTaskRequestEvent) {
	if observer, ok := ctx.Value(imageTaskRequestObserverKey{}).(ImageTaskRequestObserver); ok && observer != nil {
		observer(event)
	}
}
