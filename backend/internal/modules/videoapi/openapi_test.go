package videoapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
)

func TestOpenAPIContractAndLocalReferences(t *testing.T) {
	var spec map[string]any
	if err := json.Unmarshal(openAPISpec, &spec); err != nil {
		t.Fatal(err)
	}
	if spec["openapi"] != "3.0.3" {
		t.Fatal("unsupported OpenAPI version")
	}
	paths := spec["paths"].(map[string]any)
	for path, method := range map[string]string{
		"/v1/models": "get", "/v1/uploads": "post", "/v1/videos": "post",
		"/v1/videos/{id}": "get", "/v1/videos/{id}/content": "get", "/v1/openapi.json": "get",
	} {
		entry, exists := paths[path].(map[string]any)
		if !exists || entry[method] == nil {
			t.Errorf("missing %s %s", method, path)
		}
	}
	create := paths["/v1/videos"].(map[string]any)["post"].(map[string]any)
	headers := create["parameters"].([]any)
	header := headers[0].(map[string]any)
	if header["name"] != "Idempotency-Key" || header["required"] != true {
		t.Fatal("create schema omitted required idempotency key")
	}
	schemas := spec["components"].(map[string]any)["schemas"].(map[string]any)
	requestSchema := schemas["CreateVideo"].(map[string]any)
	if requestSchema["additionalProperties"] != false {
		t.Fatal("unknown fields allowed by schema")
	}
	model := requestSchema["properties"].(map[string]any)["model"].(map[string]any)
	if model["pattern"] != aliasPattern.String() {
		t.Fatal("public model ID pattern differs from implementation")
	}
	media := schemas["Media"].(map[string]any)
	if media["additionalProperties"] != false {
		t.Fatal("media schema permits arbitrary upstream fields")
	}
	wantOneOf := []any{
		map[string]any{"required": []any{"url"}, "not": map[string]any{"required": []any{"file_id"}}},
		map[string]any{"required": []any{"file_id"}, "not": map[string]any{"required": []any{"url"}}},
	}
	if !reflect.DeepEqual(media["oneOf"], wantOneOf) {
		t.Fatalf("media URL/file ID exclusivity missing: %#v", media["oneOf"])
	}
	fileID := media["properties"].(map[string]any)["file_id"].(map[string]any)
	if fileID["pattern"] != fileIDPattern.String() {
		t.Fatal("file ID pattern differs from implementation")
	}
	var checkReferences func(any)
	checkReferences = func(value any) {
		switch entry := value.(type) {
		case map[string]any:
			if ref, ok := entry["$ref"].(string); ok {
				if !strings.HasPrefix(ref, "#/") {
					t.Errorf("unexpected external schema reference %s", ref)
				} else {
					var target any = spec
					for _, field := range strings.Split(strings.TrimPrefix(ref, "#/"), "/") {
						m, ok := target.(map[string]any)
						if !ok {
							target = nil
							break
						}
						target = m[field]
					}
					if target == nil {
						t.Errorf("broken schema reference %s", ref)
					}
				}
			}
			for _, child := range entry {
				checkReferences(child)
			}
		case []any:
			for _, child := range entry {
				checkReferences(child)
			}
		}
	}
	checkReferences(spec)
}

func TestOpenAPISpecIsPublicAndContainsNoCredentials(t *testing.T) {
	f := newFixture(t, &fakeEngine{})
	r := httptest.NewRequest(http.MethodGet, "/v1/openapi.json", nil)
	w := httptest.NewRecorder()
	f.mux.ServeHTTP(w, r)
	if w.Code != 200 || !json.Valid(w.Body.Bytes()) || !strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") {
		t.Fatalf("public spec unavailable: %d", w.Code)
	}
	if strings.Contains(w.Body.String(), f.secret) || strings.Contains(w.Body.String(), "route-A") {
		t.Fatal("spec contains private runtime configuration")
	}
}
