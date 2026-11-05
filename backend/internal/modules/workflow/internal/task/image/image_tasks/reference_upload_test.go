package imagetasks

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
)

func largeReference(t *testing.T, transparent bool) []byte {
	t.Helper()
	im := image.NewNRGBA(image.Rect(0, 0, 1200, 900))
	state := uint32(37)
	for y := range 900 {
		for x := range 1200 {
			state = state*1664525 + 1013904223
			a := uint8(255)
			if transparent {
				a = uint8(state >> 24)
			}
			im.SetNRGBA(x, y, color.NRGBA{uint8(state), uint8(state >> 8), uint8(state >> 16), a})
		}
	}
	var out bytes.Buffer
	if err := (&png.Encoder{CompressionLevel: png.NoCompression}).Encode(&out, im); err != nil {
		t.Fatal(err)
	}
	if out.Len() <= referenceUploadBytes {
		t.Fatal("fixture must exercise compression")
	}
	return out.Bytes()
}

func TestLargeReferenceUploadPreservesOriginalAndTransparency(t *testing.T) {
	for _, transparent := range []bool{false, true} {
		data := largeReference(t, transparent)
		before := bytes.Clone(data)
		got, mime, err := referenceUploadImage(context.Background(), data)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(data, before) || len(got) > referenceUploadBytes {
			t.Fatal("original changed or upload budget exceeded")
		}
		im, _, err := image.Decode(bytes.NewReader(got))
		if err != nil {
			t.Fatal(err)
		}
		w, h := im.Bounds().Dx(), im.Bounds().Dy()
		if w > 1200 || h > 900 || w*3-h*4 < -3 || w*3-h*4 > 3 {
			t.Fatal("reference stretched or enlarged", w, h)
		}
		if transparent {
			_, _, _, a := im.At(w/2, h/2).RGBA()
			if mime != "image/png" || a == 65535 {
				t.Fatal("transparency lost")
			}
		} else if mime != "image/jpeg" {
			t.Fatal("opaque upload should use JPEG")
		}
	}
}

func TestOptimizedReferenceIsCheckpointedOnceBeforeNetworkAndReused(t *testing.T) {
	data := largeReference(t, false)
	g, _ := New("https://images.example.com", "secret")
	var checkpoint contract.ImageTaskSubmission
	ctx := contract.WithImageTaskRecorder(context.Background(), func(s contract.ImageTaskSubmission) error { checkpoint = s; return nil })
	calls := 0
	g.client = &http.Client{Transport: testTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		body, _ := io.ReadAll(req.Body)
		if !bytes.Equal(body, checkpoint.Body) || req.Header.Get("Idempotency-Key") != checkpoint.IdempotencyKey {
			t.Fatal("request differs from durable snapshot")
		}
		var payload struct {
			Image []string `json:"image"`
		}
		if err := json.Unmarshal(body, &payload); err != nil {
			t.Fatal(err)
		}
		if len(payload.Image) != 1 || !strings.HasPrefix(payload.Image[0], "data:image/jpeg;base64,") {
			t.Fatal("optimized image absent")
		}
		decoded, _ := base64.StdEncoding.DecodeString(strings.SplitN(payload.Image[0], ",", 2)[1])
		if len(decoded) > referenceUploadBytes || bytes.Equal(decoded, data) {
			t.Fatal("large original still sent")
		}
		return taskHTTP(409, `{"error":{"message":"pending"}}`), nil
	})}
	_, err := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: "test", References: []ReferenceDTO{{Data: data}}})
	var pending *contract.ImageTaskPendingError
	if !errors.As(err, &pending) || calls != 1 {
		t.Fatal(err, calls)
	}
	_, err = g.Resume(ctx, checkpoint)
	if !errors.As(err, &pending) || calls != 2 {
		t.Fatal("resume must reuse exact compressed request", err, calls)
	}
}

func TestOversizedRequestFailsBeforeCheckpointAndSubmission(t *testing.T) {
	g, _ := New("https://images.example.com", "secret")
	g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) { t.Fatal("must not submit"); return nil, nil })}
	ctx := contract.WithImageTaskRecorder(context.Background(), func(contract.ImageTaskSubmission) error { t.Fatal("must not checkpoint"); return nil })
	_, err := g.Generate(ctx, RequestDTO{Model: "gpt-image-2", Prompt: strings.Repeat("x", imageSubmissionMaxBytes)})
	if err == nil || !strings.Contains(err.Error(), "48MB") {
		t.Fatal(err)
	}
}

func TestReferenceUploadCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, _, err := referenceUploadImage(ctx, []byte("unused"))
	if !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestLargeReferenceHonorsEXIFOrientation(t *testing.T) {
	im := image.NewRGBA(image.Rect(0, 0, 80, 40))
	for y := range 40 {
		for x := range 80 {
			c := color.RGBA{255, 0, 0, 255}
			if x >= 40 {
				c = color.RGBA{0, 0, 255, 255}
			}
			im.SetRGBA(x, y, c)
		}
	}
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, im, nil); err != nil {
		t.Fatal(err)
	}
	// Little-endian TIFF: one IFD0 orientation SHORT, rotate 90 degrees CW.
	exif := []byte{'E', 'x', 'i', 'f', 0, 0, 'I', 'I', 42, 0, 8, 0, 0, 0, 1, 0,
		0x12, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0}
	segment := []byte{0xff, 0xe1, 0, 0}
	binary.BigEndian.PutUint16(segment[2:], uint16(len(exif)+2))
	data := append(bytes.Clone(encoded.Bytes()[:2]), segment...)
	data = append(data, exif...)
	data = append(data, encoded.Bytes()[2:]...)
	data = append(data, make([]byte, referenceUploadBytes)...)
	got, _, err := referenceUploadImage(context.Background(), data)
	if err != nil {
		t.Fatal(err)
	}
	result, _, err := image.Decode(bytes.NewReader(got))
	if err != nil || result.Bounds().Dx() != 40 || result.Bounds().Dy() != 80 {
		t.Fatal("orientation dimensions incorrect", err)
	}
	r, _, b, _ := result.At(20, 10).RGBA()
	if r <= b {
		t.Fatal("rotated reference lost top red region")
	}
	r, _, b, _ = result.At(20, 70).RGBA()
	if b <= r {
		t.Fatal("rotated reference lost bottom blue region")
	}
}

func TestLargeAnimatedReferenceIsNotFlattened(t *testing.T) {
	data := largeReference(t, false)
	// Insert a valid-sized APNG animation-control chunk before IHDR.
	chunk := make([]byte, 20)
	binary.BigEndian.PutUint32(chunk, 8)
	copy(chunk[4:8], "acTL")
	data = append(append(bytes.Clone(data[:8]), chunk...), data[8:]...)
	_, _, err := referenceUploadImage(context.Background(), data)
	if err == nil || !strings.Contains(err.Error(), "动态图") {
		t.Fatal("animated reference must not silently lose frames", err)
	}
}

func Test413WithRetryAfterDoesNotClaimDefinitiveRejection(t *testing.T) {
	if definitiveSubmissionFailure(&requestFailure{status: http.StatusRequestEntityTooLarge, after: 1}) {
		t.Fatal("temporary payload rejection must remain uncertain")
	}
}

func Test413RecoveryRemainsUncertainAndDoesNotRefund(t *testing.T) {
	g, _ := New("https://images.example.com", "secret")
	g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) { return taskHTTP(413, "too large"), nil })}
	ctx := meter.WithObserver(context.Background(), func(meter.Usage) error { t.Fatal("cannot infer original billing from replay rejection"); return nil })
	_, err := g.Resume(ctx, contract.ImageTaskSubmission{Base: g.base, Credential: g.key, IdempotencyKey: "existing", Body: []byte(`{"model":"gpt-image-2"}`)})
	var pending *contract.ImageTaskPendingError
	if !errors.As(err, &pending) {
		t.Fatal(err)
	}
	if !strings.Contains(err.Error(), "大小限制") {
		t.Fatal("missing actionable error", err)
	}
}
