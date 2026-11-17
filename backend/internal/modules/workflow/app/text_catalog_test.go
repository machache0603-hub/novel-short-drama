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

type textCatalogTransport func(*http.Request) (*http.Response, error)

func (f textCatalogTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestTextCatalogAdminOnlyDoesNotWriteConfigurationOrReturnKey(t *testing.T) {
	calls := 0
	registry := &textProviderRegistry{managed: []managedTextProvider{{ID: "tp_fixture", Name: "fixture", Base: "https://relay.example/v1", Key: "private-fixture-key", Models: []string{"original-model"}}}}
	registry.catalog = ai.NewModelCatalog(&http.Client{Transport: textCatalogTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.Method != "GET" || req.Header.Get("Authorization") != "Bearer private-fixture-key" {
			t.Fatal("unexpected saved-key request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"data":[{"id":"discovered-model"}]}`)), Header: http.Header{}}, nil
	})})
	s := &service{textProviders: registry}
	before, _ := json.Marshal(registry.managed)
	request := domain.TextCatalogRequest{ProviderID: "tp_fixture", Base: "https://relay.example/v1", Protocol: "responses"}
	admin := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
	for _, ctx := range []context.Context{context.Background(), testWorkflowContext(), ctxutil.WithReadOnly(admin, true)} {
		if _, err := s.DiscoverTextModels(ctx, request); err == nil {
			t.Fatal("unauthorized catalog query accepted")
		}
	}
	if calls != 0 {
		t.Fatal("unauthorized request reached upstream")
	}
	result, err := s.DiscoverTextModels(admin, request)
	after, _ := json.Marshal(registry.managed)
	public, _ := json.Marshal(result)
	if err != nil || calls != 1 || len(result.Models) != 1 || string(before) != string(after) || strings.Contains(string(public), "private-fixture-key") {
		t.Fatal("catalog wrote configuration, leaked a key, or failed", result, err, calls)
	}
	for _, altered := range []domain.TextCatalogRequest{
		{ProviderID: "tp_fixture", Base: "https://other.example/v1", Protocol: "responses"},
		{ProviderID: "tp_missing", Base: "https://relay.example/v1", Protocol: "responses"},
		{Base: "https://127.0.0.1/v1", Key: "key", Protocol: "responses"},
		{Base: "http://relay.example/v1", Key: "key", Protocol: "responses"},
		{Base: "https://relay.example/v1", Key: "key", Protocol: "invalid"},
	} {
		if _, err := s.DiscoverTextModels(admin, altered); err == nil {
			t.Fatal("invalid endpoint or old-key exfiltration permitted")
		}
	}
	if calls != 1 {
		t.Fatal("invalid connection sent credentials")
	}
}
