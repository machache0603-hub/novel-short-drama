package workflowhttp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

type textCatalogStub struct {
	Service
	calls int
	req   domain.TextCatalogRequest
	user  domain.UserTextCatalogRequest
}

func (s *textCatalogStub) DiscoverMyTextModels(ctx context.Context, req domain.UserTextCatalogRequest) (domain.TextCatalogDTO, error) {
	s.calls++
	s.user = req
	return domain.TextCatalogDTO{Models: []domain.TextCatalogModel{{ID: "user-model"}}}, nil
}

func (s *textCatalogStub) DiscoverTextModels(ctx context.Context, req domain.TextCatalogRequest) (domain.TextCatalogDTO, error) {
	s.calls++
	s.req = req
	return domain.TextCatalogDTO{Models: []domain.TextCatalogModel{{ID: "fixture-model"}}}, nil
}

func TestTextCatalogRouteStrictRequestAndResponse(t *testing.T) {
	s := &textCatalogStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	valid := `{"providerId":"tp_fixture","base":"https://relay.example/v1","key":"fixture","protocol":"responses","gateway":"sub2api"}`
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/admin/text-providers/models", strings.NewReader(valid)))
	var body struct {
		Code int                   `json:"code"`
		Data domain.TextCatalogDTO `json:"data"`
	}
	if response.Code != 200 || json.Unmarshal(response.Body.Bytes(), &body) != nil || body.Code != 0 || len(body.Data.Models) != 1 || s.req.ProviderID != "tp_fixture" || s.req.Gateway != "sub2api" {
		t.Fatal("catalog response contract", response.Code, response.Body.String())
	}
	for _, raw := range []string{`{`, valid + `{}`, `{"role":"admin"}`, `{"key":"` + strings.Repeat("x", 17000) + `"}`} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/admin/text-providers/models", strings.NewReader(raw)))
		if w.Code != 400 {
			t.Fatal("invalid catalog request accepted", w.Code)
		}
	}
	if s.calls != 1 {
		t.Fatal("invalid body reached service")
	}
}

func TestUserTextCatalogRouteStrictRequest(t *testing.T) {
	s := &textCatalogStub{}
	mux := http.NewServeMux()
	NewHandler(s).RegisterRoutes(mux)
	valid := `{"connectionId":"c_1","base":"https://relay.example/v1","protocol":"messages","gateway":"standard"}`
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/workflows/models/catalog", strings.NewReader(valid)))
	if response.Code != 200 || !strings.Contains(response.Body.String(), "user-model") || s.user.ConnectionID != "c_1" || s.user.Protocol != "messages" {
		t.Fatal("user catalog response contract", response.Code, response.Body.String())
	}
	for _, raw := range []string{`{`, valid + `{}`, `{"ownerId":7}`, `{"key":"` + strings.Repeat("x", 17000) + `"}`} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/workflows/models/catalog", strings.NewReader(raw)))
		if w.Code != 400 {
			t.Fatal("invalid user catalog request accepted", w.Code)
		}
	}
	if s.calls != 1 {
		t.Fatal("invalid body reached service")
	}
}
