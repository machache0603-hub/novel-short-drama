package app

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
)

func TestManagedTextProviderLifecycle(t *testing.T) {
	reg := &modelRegistry{}
	store := &textProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}
	providers := &textProviderRegistry{managedStore: store, models: reg}
	item, err := providers.saveManaged(context.Background(), "", managedTextProvider{
		Name: "DeepSeek", Base: "https://api.deepseek.com/v1", Key: "sk-secret", Models: []string{"deepseek-chat"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if item.Enabled || item.KeyMasked == "" {
		t.Fatalf("new provider should be disabled and masked: %+v", item)
	}
	if len(reg.List()) != 0 {
		t.Fatal("disabled provider must not be visible to users")
	}
	if err := providers.enableManaged(context.Background(), item.ID, true); err != nil {
		t.Fatal(err)
	}
	models := reg.List()
	if len(models) != 1 || models[0].Ref != "platform:DeepSeek:deepseek-chat" {
		t.Fatalf("unexpected managed model list: %+v", models)
	}
	if reg.Resolve(models[0].Ref).Name() == "模型不可用" {
		t.Fatal("managed model resolved to unavailable provider")
	}
	data, _ := json.Marshal(providers.adminList())
	if strings.Contains(string(data), "sk-secret") {
		t.Fatal("admin response leaked API key")
	}
}
