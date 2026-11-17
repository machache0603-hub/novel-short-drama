package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/ctxutil"
)

// 我的模型目录：本人才能查询；Key 只沿用本人同连接、同地址的已保存值；不写配置、不返回 Key；代看与私网地址被拒绝。
func TestUserTextCatalogUsesOnlyOwnSavedKeyAndNeverLeaksIt(t *testing.T) {
	var auths []string
	registry := &textProviderRegistry{}
	registry.catalog = ai.NewModelCatalog(&http.Client{Transport: textCatalogTransport(func(req *http.Request) (*http.Response, error) {
		auths = append(auths, req.Header.Get("Authorization"))
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"data":[{"id":"model-b"},{"id":"model-a"}]}`)), Header: http.Header{}}, nil
	})})
	models := &modelRegistry{Users: []userModel{
		{OwnerID: 7, ID: "m1", Name: "mine", Base: "https://relay.example/v1", Model: "old", Key: "own-saved-key", ConnectionID: "c_own"},
		{OwnerID: 8, ID: "m2", Name: "other", Base: "https://relay.example/v1", Model: "old", Key: "other-user-key", ConnectionID: "c_other"},
	}}
	s := &service{textProviders: registry, models: models}
	before, _ := json.Marshal(models.Users)
	owner := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 7, Role: "user"})
	saved := domain.UserTextCatalogRequest{ConnectionID: "c_own", Base: "https://relay.example/v1/", Protocol: "chat_completions"}

	for _, ctx := range []context.Context{context.Background(), ctxutil.WithReadOnly(owner, true)} {
		if _, err := s.DiscoverMyTextModels(ctx, saved); err == nil {
			t.Fatal("anonymous or read-only catalog query accepted")
		}
	}
	for _, bad := range []domain.UserTextCatalogRequest{
		{ConnectionID: "c_other", Base: "https://relay.example/v1", Protocol: "chat_completions"},
		{ConnectionID: "c_own", Base: "https://attacker.example/v1", Protocol: "chat_completions"},
		{Base: "https://127.0.0.1/v1", Key: "k", Protocol: "chat_completions"},
		{Base: "http://relay.example/v1", Key: "k", Protocol: "chat_completions"},
		{Base: "https://relay.example/v1", Key: "k", Protocol: "invalid"},
	} {
		if _, err := s.DiscoverMyTextModels(owner, bad); err == nil {
			t.Fatal("foreign key, altered address or invalid endpoint permitted", bad)
		}
	}
	if len(auths) != 0 {
		t.Fatal("rejected request reached upstream", auths)
	}

	result, err := s.DiscoverMyTextModels(owner, saved)
	public, _ := json.Marshal(result)
	if err != nil || len(result.Models) != 2 || result.Models[0].ID != "model-a" || strings.Contains(string(public), "own-saved-key") {
		t.Fatal("saved-key catalog failed or leaked the key", result, err)
	}
	if _, err := s.DiscoverMyTextModels(owner, domain.UserTextCatalogRequest{Base: "https://new.example/v1", Key: "typed-key", Protocol: "responses", Gateway: "newapi"}); err != nil {
		t.Fatal("typed key catalog failed", err)
	}
	if len(auths) != 2 || auths[0] != "Bearer own-saved-key" || auths[1] != "Bearer typed-key" {
		t.Fatal("unexpected credentials sent upstream", auths)
	}
	after, _ := json.Marshal(models.Users)
	if string(before) != string(after) {
		t.Fatal("catalog query modified saved models")
	}
}
