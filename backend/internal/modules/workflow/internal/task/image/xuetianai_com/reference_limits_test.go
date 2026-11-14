package xuetianai

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestXuetianConfiguredReferenceAndWireLimits(t *testing.T) {
	limits := contract.DefaultImageReferenceLimits(32, false)
	data := xuetianPNG(t)
	r := RequestDTO{Model: "gpt-image-2", Prompt: "中文 & <tag> \"quote\"", Quality: "high", ReferenceLimits: &limits, References: []ReferenceDTO{{Data: data}}}
	n, err := ReferenceWireBytes(context.Background(), r.References[0], limits)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := imageRequestBody(r, []string{strings.Repeat("a", int(n))})
	raw, _ := json.Marshal(body)
	limits.MaxRequestBytes = int64(len(raw))
	if err = ValidateRequestBudget(r, []int64{n}); err != nil {
		t.Fatal(err)
	}
	limits.MaxRequestBytes--
	if err = ValidateRequestBudget(r, []int64{n}); err == nil {
		t.Fatal("configured body budget ignored")
	}
	limits.MaxRequestBytes = 0
	if err = ValidateRequestBudget(r, []int64{512 << 20}); err != nil {
		t.Fatal("legacy synchronous body cap changed", err)
	}
	r.References = make([]ReferenceDTO, 32)
	if ValidateParams(r) != nil {
		t.Fatal("count override ignored")
	}
	limits.MaxReferences = 31
	if err = ValidateParams(r); err == nil || !strings.Contains(err.Error(), "31") {
		t.Fatal(err)
	}
	limits.MaxImageBytes = 1 << 20
	limits.MaxTotalBytes = 2 << 20
	r.References = []ReferenceDTO{{Data: append(bytes.Clone(data), make([]byte, 1<<20)...)}}
	g, _ := New("https://images.example.com", "secret", "0.1")
	g.client = &http.Client{Transport: testTransport(func(*http.Request) (*http.Response, error) {
		t.Fatal("raw size rejection sent a POST")
		return nil, nil
	})}
	_, err = g.Generate(context.Background(), r)
	if err == nil || !strings.Contains(err.Error(), "1MB") {
		t.Fatal(err)
	}
	r.References = nil
	r.Prompt = strings.Repeat("x", 2<<20)
	limits.MaxRequestBytes = 1 << 20
	_, err = g.Generate(context.Background(), r)
	if err == nil || !strings.Contains(err.Error(), "1MB") {
		t.Fatal(err)
	}
}
