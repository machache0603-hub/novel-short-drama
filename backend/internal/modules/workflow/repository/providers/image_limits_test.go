package providers

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
)

func TestImageProviderReferenceLimitsLegacyAndFileRoundTrip(t *testing.T) {
	var provider ManagedImageProvider
	old := []byte(`{"id":"original","name":"test","protocol":"image-tasks","key":"keep-key","enabled":true,"models":["gpt-image-2"]}`)
	if err := json.Unmarshal(old, &provider); err != nil || provider.ReferenceLimits != nil {
		t.Fatal(err)
	}
	store := ImageProviderStore{Path: filepath.Join(t.TempDir(), "platform-image-providers.json")}
	if err := store.Save(context.Background(), []ManagedImageProvider{provider}); err != nil {
		t.Fatal(err)
	}
	loaded, err := store.Load(context.Background())
	if err != nil || len(loaded) != 1 || loaded[0].ReferenceLimits != nil {
		t.Fatal(err)
	}
	maximum, disabled := 32, false
	loaded[0].ReferenceLimits = &contract.ImageReferenceLimits{MaxReferences: &maximum, AutoCompress: &disabled}
	if err = store.Save(context.Background(), loaded); err != nil {
		t.Fatal(err)
	}
	again, err := store.Load(context.Background())
	if err != nil || again[0].Key != "keep-key" || !again[0].Enabled || *again[0].ReferenceLimits.MaxReferences != 32 || *again[0].ReferenceLimits.AutoCompress {
		t.Fatal(err, again)
	}
	raw, _ := json.Marshal(again[0])
	var postgres ManagedImageProvider
	if err = json.Unmarshal(raw, &postgres); err != nil || *postgres.ReferenceLimits.MaxReferences != 32 {
		t.Fatal("same JSONB payload failed", err)
	}
}
