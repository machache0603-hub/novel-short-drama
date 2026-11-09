package filedownload

import (
	"crypto/sha256"
	"fmt"
)

// ImageValidationError is created only after a complete payload was read.
// Details and digest are admin diagnostics, never a public response message.
type ImageValidationError struct {
	Reason string
	Detail string
	SHA256 string
	Bytes  int
}

func (e *ImageValidationError) Error() string { return "成品下载图片内容损坏或不完整" }
func (e *ImageValidationError) Diagnostic() string {
	return fmt.Sprintf("image_%s: %s; bytes=%d; sha256=%s", e.Reason, e.Detail, e.Bytes, e.SHA256)
}
func invalidImage(data []byte, reason, detail string) error {
	return &ImageValidationError{Reason: reason, Detail: detail, SHA256: fmt.Sprintf("%x", sha256.Sum256(data)), Bytes: len(data)}
}
