package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestConfiguredReferenceCompressionAndBudget(t *testing.T) {
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, image.NewRGBA(image.Rect(0, 0, 4000, 4))); err != nil {
		t.Fatal(err)
	}
	data := append(encoded.Bytes(), make([]byte, 300<<10)...)
	limits := contract.DefaultImageReferenceLimits(32, true)
	limits.CompressionThresholdBytes = 256 << 10
	limits.CompressionMaxEdge = 512
	got, mime, err := referenceUploadImage(context.Background(), data, limits)
	if err != nil {
		t.Fatal(err)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(got))
	if err != nil || cfg.Width != 512 || int64(len(got)) > limits.CompressionThresholdBytes || mime != "image/png" {
		t.Fatal(cfg, mime, err)
	}
	limits.AutoCompress = false
	got, _, err = referenceUploadImage(context.Background(), data, limits)
	if err != nil || !bytes.Equal(got, data) {
		t.Fatal("disabled compression modified bytes", err)
	}
	limits.AutoCompress = true
	limits.CompressionThresholdBytes = 1 << 20
	got, _, err = referenceUploadImage(context.Background(), data, limits)
	if err != nil || !bytes.Equal(got, data) {
		t.Fatal("configured trigger ignored", err)
	}
	limits.CompressionThresholdBytes = 256 << 10
	limits.CompressionMaxEdge = 8192
	got, _, err = referenceUploadImage(context.Background(), data, limits)
	cfg, _, _ = image.DecodeConfig(bytes.NewReader(got))
	if err != nil || cfg.Width != 4000 {
		t.Fatal("configured edge ignored or upscaled", cfg, err)
	}
	r := RequestDTO{Model: "gpt-image-2", Prompt: "含 \"引号\" <tag> & 中文\n", References: []ReferenceDTO{{Data: data}}, ReferenceLimits: &limits}
	images, err := referenceUploadImages(context.Background(), r.References, limits)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := imageRequestBody(r, images)
	raw, _ := json.Marshal(body)
	n, err := ReferenceWireBytes(context.Background(), r.References[0], limits)
	if err != nil {
		t.Fatal(err)
	}
	limits.MaxRequestBytes = int64(len(raw))
	if err = ValidateRequestBudget(r, []int64{n}); err != nil {
		t.Fatal("exact budget must include escaped prompt", err)
	}
	limits.MaxRequestBytes--
	if err = ValidateRequestBudget(r, []int64{n}); err == nil {
		t.Fatal("one-byte oversized request accepted")
	}
	r.References = make([]ReferenceDTO, 32)
	if err = ValidateParams(r); err != nil {
		t.Fatal("configured count ignored", err)
	}
	limits.MaxReferences = 31
	if err = ValidateParams(r); err == nil || !strings.Contains(err.Error(), "31") {
		t.Fatal(err)
	}
}

func TestConfiguredBodyRejectionAndOriginalSubmissionSurvivesNewLimits(t *testing.T) {
	g, _ := New("https://images.example.com", "secret")
	limits := contract.DefaultImageReferenceLimits(1, true)
	limits.MaxRequestBytes = 1 << 20
	limits.AutoCompress = false
	r := RequestDTO{Model: "gpt-image-2", Prompt: strings.Repeat("p", 2<<20), ReferenceLimits: &limits}
	calls := 0
	originalBody, _ := json.Marshal(map[string]any{"model": r.Model, "prompt": r.Prompt, "image": []string{"original-upload"}})
	g.client = &http.Client{Transport: testTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		got, _ := io.ReadAll(req.Body)
		if req.Header.Get("Idempotency-Key") != "original-key" || !bytes.Equal(got, originalBody) {
			t.Fatal("resume changed saved body/key")
		}
		return taskHTTP(409, `{"error":{"message":"pending"}}`), nil
	})}
	ctx := contract.WithImageTaskRecorder(context.Background(), func(contract.ImageTaskSubmission) error { t.Fatal("rejected request persisted"); return nil })
	_, err := g.Generate(ctx, r)
	if err == nil || !strings.Contains(err.Error(), "1MB") || calls != 0 {
		t.Fatal(err, calls)
	}
	_, err = g.Resume(context.Background(), contract.ImageTaskSubmission{Base: g.base, Credential: g.key, IdempotencyKey: "original-key", Body: originalBody})
	var pending *contract.ImageTaskPendingError
	if !errors.As(err, &pending) || calls != 1 {
		t.Fatal("new limits must not revalidate persisted submission", err, calls)
	}
}
