package repository

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestImageSubmissionPreservesExactRequestAndPrivateSnapshot(t *testing.T) {
	ctx := context.Background()
	root := filepath.Join(t.TempDir(), "submissions")
	s, err := NewImageSubmissionStore(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	body := []byte("{ \n \"prompt\":\"人物\\n林天\\u0026\", \"n\":1, \"image\":[\"data:image/png;base64,AA==\"] }")
	r := domain.ImageSubmission{Delivery: domain.ImageDelivery{ID: "img_original", OwnerID: 1}, Submission: contract.ImageTaskSubmission{Base: "https://images.example.com", Credential: "secret", IdempotencyKey: "original-key", Body: body}}
	if err = s.Save(ctx, r); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(root, r.Delivery.ID+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var stored map[string]json.RawMessage
	if err = json.Unmarshal(raw, &stored); err != nil {
		t.Fatal(err)
	}
	var source map[string]json.RawMessage
	if err = json.Unmarshal(stored["submission"], &source); err != nil {
		t.Fatal(err)
	}
	if len(source["body"]) == 0 || source["body"][0] != '"' {
		t.Fatal("request body must be encoded as bytes, not nested JSON")
	}
	if runtime.GOOS != "windows" {
		info, e := os.Stat(filepath.Join(root, r.Delivery.ID+".json"))
		if e != nil || info.Mode().Perm() != 0600 {
			t.Fatal("submission file must be private", e)
		}
	}
	restarted, err := NewImageSubmissionStore(ctx, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	items, err := restarted.List(ctx)
	if err != nil || len(items) != 1 {
		t.Fatal(err, len(items))
	}
	got := items[0].Submission
	if !bytes.Equal(got.Body, body) || got.IdempotencyKey != r.Submission.IdempotencyKey || got.Credential != r.Submission.Credential {
		t.Fatal("restart changed original request identity")
	}
	items[0].Submission.TaskID = "imgtask_original"
	if err = restarted.Save(ctx, items[0]); err != nil {
		t.Fatal(err)
	}
	items, _ = restarted.List(ctx)
	if len(items) != 1 || items[0].Submission.TaskID != "imgtask_original" || !bytes.Equal(items[0].Submission.Body, body) {
		t.Fatal("task identity update replaced payload")
	}
	if err = restarted.Delete(ctx, r.Delivery.ID); err != nil {
		t.Fatal(err)
	}
	if err = restarted.Delete(ctx, r.Delivery.ID); err != nil {
		t.Fatal("cleanup must be idempotent", err)
	}
}

func TestImageSubmissionRejectsUnsafeIdentityAndInvalidPayload(t *testing.T) {
	s, err := NewImageSubmissionStore(context.Background(), t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range []domain.ImageSubmission{
		{Delivery: domain.ImageDelivery{ID: "../img_escape", OwnerID: 1}},
		{Delivery: domain.ImageDelivery{ID: "img_valid", OwnerID: 1}, Submission: contract.ImageTaskSubmission{Base: "https://images.example.com", Credential: "secret", IdempotencyKey: "key", Body: []byte("truncated")}},
	} {
		if s.Save(context.Background(), r) == nil {
			t.Fatal("invalid checkpoint accepted")
		}
	}
}
