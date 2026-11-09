package filedownload

import (
	"bytes"
	"errors"
	"image"
	"image/png"
	"strings"
	"testing"
)

func TestImageValidationDiagnosticCategories(t *testing.T) {
	var pngFile bytes.Buffer
	if err := png.Encode(&pngFile, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		data   []byte
		reason string
	}{{bytes.Repeat([]byte{0}, int(MaxBytes+1)), "too_large"}, {[]byte("avif unsupported"), "unsupported_format"}, {pngFile.Bytes()[:33], "decode_failed"}} {
		_, _, err := ValidateImage(c.data)
		var invalid *ImageValidationError
		if !errors.As(err, &invalid) || invalid.Reason != c.reason || len(invalid.SHA256) != 64 || invalid.Bytes != len(c.data) {
			t.Fatal(err)
		}
		if strings.Contains(err.Error(), invalid.SHA256) || strings.Contains(err.Error(), invalid.Reason) {
			t.Fatal("diagnostic leaked")
		}
	}
}
