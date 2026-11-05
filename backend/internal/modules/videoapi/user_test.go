package videoapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"

	"backend/internal/middleware"
	"backend/internal/pkg/ctxutil"
)

type fixtureSessions struct{}

func (fixtureSessions) ValidateToken(_ context.Context, token string) (ctxutil.User, error) {
	switch token {
	case "session-one":
		return ctxutil.User{ID: 1, Role: "user"}, nil
	case "session-two":
		return ctxutil.User{ID: 2, Role: "user"}, nil
	}
	return ctxutil.User{}, errors.New("invalid browser session")
}
func newUserFixture(t *testing.T) *fixture {
	t.Helper()
	f := newFixture(t, &fakeEngine{})
	protected := http.NewServeMux()
	f.module.RegisterUserRoutes(protected)
	f.mux.Handle("/api/video-api/", middleware.Auth(fixtureSessions{})(middleware.RequireAuth(protected)))
	return f
}
func userCall(f *fixture, method, path, session, body string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	if session != "" {
		r.AddCookie(&http.Cookie{Name: ctxutil.SessionCookieName, Value: session})
	}
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	f.mux.ServeHTTP(w, r)
	return w
}
func decodeEnvelope[T any](t *testing.T, w *httptest.ResponseRecorder) T {
	t.Helper()
	var envelope struct {
		Code int `json:"code"`
		Data T   `json:"data"`
	}
	if w.Code != 200 {
		t.Fatalf("HTTP %d: %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Code != 0 {
		t.Fatalf("failed response envelope: %s", w.Body.String())
	}
	return envelope.Data
}

func TestUserCreatesOwnKeyOnceAndReadsOnlyOwnMetadata(t *testing.T) {
	f := newUserFixture(t)
	other, _, err := f.module.createKey(context.Background(), "other-user-private-name", 2)
	if err != nil {
		t.Fatal(err)
	}
	created := userCall(f, "POST", "/api/video-api/keys", "session-one", `{"name":"我的服务"}`)
	item := decodeEnvelope[struct {
		Key    Key    `json:"key"`
		Secret string `json:"secret"`
	}](t, created)
	if item.Key.UserID != 1 || item.Key.Name != "我的服务" || !strings.HasPrefix(item.Secret, "sk-") || len(item.Secret) != 67 {
		t.Fatalf("unexpected created key: %#v", item.Key)
	}
	if created.Header().Get("Cache-Control") != "no-store" || !strings.Contains(created.Header().Get("Vary"), "Cookie") {
		t.Fatal("secret response may be cached")
	}
	list := userCall(f, "GET", "/api/video-api/keys", "session-one", "")
	keys := decodeEnvelope[[]Key](t, list)
	if len(keys) != 2 {
		t.Fatalf("expected original and new own key, got %d", len(keys))
	}
	for _, key := range keys {
		if key.UserID != 1 {
			t.Fatal("another user's API key was listed")
		}
	}
	if strings.Contains(list.Body.String(), item.Secret) || strings.Contains(list.Body.String(), `"hash"`) ||
		strings.Contains(list.Body.String(), other.ID) || strings.Contains(list.Body.String(), "other-user-private-name") {
		t.Fatal("private key data leaked in listing")
	}
	if list.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("key listing may be cached")
	}
	data, err := os.ReadFile(filepath.Join(f.dir, "video-api.json"))
	if err != nil || strings.Contains(string(data), item.Secret) {
		t.Fatal("new self-service key was stored in plaintext")
	}
	// The new key works on the public API but cannot be used to manage itself.
	if got := call(f, "GET", "/v1/models", item.Secret, "", "", false); got.Code != 200 {
		t.Fatalf("new API key cannot call public API: %d", got.Code)
	}
	if got := call(f, "GET", "/api/video-api/keys", item.Secret, "", "", false); got.Code != 401 {
		t.Fatal("API key gained session management privileges")
	}
}

func TestUserKeyRevokeIsOwnedIdempotentAndImmediate(t *testing.T) {
	f := newUserFixture(t)
	for _, path := range []string{"/api/video-api/keys/" + f.key.ID, "/api/video-api/keys/key_missing"} {
		got := userCall(f, "DELETE", path, "session-two", "")
		if got.Code != 404 {
			t.Fatalf("foreign or missing key must return 404, got %d", got.Code)
		}
	}
	first := userCall(f, "DELETE", "/api/video-api/keys/"+f.key.ID, "session-one", "")
	firstKey := decodeEnvelope[Key](t, first)
	if firstKey.RevokedAt == "" || firstKey.UserID != 1 || firstKey.ID != f.key.ID {
		t.Fatal("owned key not revoked")
	}
	second := userCall(f, "DELETE", "/api/video-api/keys/"+f.key.ID, "session-one", "")
	secondKey := decodeEnvelope[Key](t, second)
	if firstKey != secondKey {
		t.Fatal("repeat revocation changed the record")
	}
	list := decodeEnvelope[[]Key](t, userCall(f, "GET", "/api/video-api/keys", "session-one", ""))
	if len(list) != 1 || list[0].RevokedAt == "" {
		t.Fatal("revoked keys must remain visible in own history")
	}
	if got := call(f, "GET", "/v1/models", f.secret, "", "", false); got.Code != 401 {
		t.Fatal("revoked self-service key remains usable")
	}
	if first.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("revoke result may be cached")
	}
}

func TestUserManagementRequiresActiveSessionOnEveryEndpoint(t *testing.T) {
	f := newUserFixture(t)
	endpoints := []struct{ method, path, body string }{
		{"GET", "/api/video-api/keys", ""},
		{"POST", "/api/video-api/keys", `{"name":"test"}`},
		{"DELETE", "/api/video-api/keys/" + f.key.ID, ""},
		{"GET", "/api/video-api/models", ""},
	}
	for _, endpoint := range endpoints {
		got := userCall(f, endpoint.method, endpoint.path, "", endpoint.body)
		if got.Code != 401 {
			t.Errorf("unauthenticated %s got %d", endpoint.path, got.Code)
		}
		got = call(f, endpoint.method, endpoint.path, f.secret, "", endpoint.body, false)
		if got.Code != 401 {
			t.Errorf("API-key management %s got %d", endpoint.path, got.Code)
		}
	}
	f.users.mu.Lock()
	f.users.disabled[1] = true
	f.users.mu.Unlock()
	for _, endpoint := range endpoints {
		got := userCall(f, endpoint.method, endpoint.path, "session-one", endpoint.body)
		if got.Code != 403 || got.Header().Get("Cache-Control") != "no-store" {
			t.Errorf("disabled-user %s got %d, cache %s", endpoint.path, got.Code, got.Header().Get("Cache-Control"))
		}
	}
}

func TestUserSessionBoundaryRejectsAPIKeyContextAndReadonlyView(t *testing.T) {
	f := newUserFixture(t)
	mux := http.NewServeMux()
	f.module.RegisterUserRoutes(mux)
	contexts := []struct {
		token    string
		readOnly bool
		want     int
	}{
		{token: "", want: 401},
		{token: f.secret, want: 401},
		{token: "session-one", readOnly: true, want: 403},
	}
	for _, test := range contexts {
		ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
		ctx = ctxutil.WithAuthToken(ctx, test.token)
		ctx = ctxutil.WithReadOnly(ctx, test.readOnly)
		r := httptest.NewRequest("POST", "/api/video-api/keys", strings.NewReader(`{"name":"blocked"}`)).WithContext(ctx)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != test.want {
			t.Errorf("token/read-only boundary got %d, want %d", w.Code, test.want)
		}
	}
}

func TestUserCreateRejectsOwnerAndUnknownFields(t *testing.T) {
	f := newUserFixture(t)
	for _, body := range []string{
		`{"name":"x","userId":2}`,
		`{"name":"x","userId":1}`,
		`{"name":"x","user_id":2}`,
		`{"name":"x","secret":"sk-user-chosen"}`,
		`{"name":"x","revokedAt":""}`,
		`{"name":"x","anything":true}`,
		`{"name":"   "}`,
		`{"name":17}`,
	} {
		got := userCall(f, "POST", "/api/video-api/keys", "session-one", body)
		if got.Code != 400 {
			t.Errorf("invalid create accepted: %d", got.Code)
		}
	}
	keys := decodeEnvelope[[]Key](t, userCall(f, "GET", "/api/video-api/keys", "session-one", ""))
	if len(keys) != 1 {
		t.Fatal("invalid create mutated registry")
	}
}

func TestOwnerKeyLimitIsAtomicAndRevocationFreesSlot(t *testing.T) {
	f := newUserFixture(t)
	const attempts = 25
	var wg sync.WaitGroup
	results := make(chan *httptest.ResponseRecorder, attempts)
	for i := 0; i < attempts; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			results <- userCall(f, "POST", "/api/video-api/keys", "session-one", fmt.Sprintf(`{"name":"client-%d"}`, i))
		}(i)
	}
	wg.Wait()
	close(results)
	created, limited := 0, 0
	for result := range results {
		switch result.Code {
		case 200:
			created++
		case 429:
			limited++
		default:
			t.Fatalf("unexpected create status %d", result.Code)
		}
	}
	if created != maxOwnerActiveKeys-1 || limited != attempts-created {
		t.Fatalf("quota race: %d created / %d limited", created, limited)
	}
	keys := decodeEnvelope[[]Key](t, userCall(f, "GET", "/api/video-api/keys", "session-one", ""))
	if len(keys) != maxOwnerActiveKeys {
		t.Fatalf("got %d keys above/below cap", len(keys))
	}
	if _, _, err := f.module.createKey(context.Background(), "admin also respects user quota", 1); err == nil {
		t.Fatal("administrator bypassed per-owner quota")
	}
	decodeEnvelope[Key](t, userCall(f, "DELETE", "/api/video-api/keys/"+f.key.ID, "session-one", ""))
	if got := userCall(f, "POST", "/api/video-api/keys", "session-one", `{"name":"replacement"}`); got.Code != 200 {
		t.Fatal("revoking key did not free slot")
	}
	if got := userCall(f, "POST", "/api/video-api/keys", "session-two", `{"name":"independent quota"}`); got.Code != 200 {
		t.Fatal("another user inherited first user's quota")
	}
}

func TestLegacyKeysAboveLimitRemainVisibleAndUsable(t *testing.T) {
	f := newUserFixture(t)
	err := f.module.repo.access(context.Background(), true, func(s *state) error {
		for i := 0; i < maxOwnerActiveKeys+2; i++ {
			id := fmt.Sprintf("legacy_%d", i)
			s.Keys[id] = keyRecord{Key: Key{ID: id, UserID: 1, Name: "legacy"}, Hash: digest([]byte(id))}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	keys := decodeEnvelope[[]Key](t, userCall(f, "GET", "/api/video-api/keys", "session-one", ""))
	if len(keys) != maxOwnerActiveKeys+3 {
		t.Fatal("legacy keys were removed to enforce quota")
	}
	for _, key := range keys {
		if key.RevokedAt != "" {
			t.Fatal("legacy key was automatically revoked")
		}
	}
	if got := call(f, "GET", "/v1/models", f.secret, "", "", false); got.Code != 200 {
		t.Fatal("existing key stopped working due to owner quota")
	}
	if got := userCall(f, "POST", "/api/video-api/keys", "session-one", `{"name":"over quota"}`); got.Code != 429 {
		t.Fatal("new key added above legacy quota")
	}
}

func TestUserModelsMatchPublicContractWithoutRouteDisclosure(t *testing.T) {
	f := newUserFixture(t)
	got := userCall(f, "GET", "/api/video-api/models", "session-one", "")
	models := decodeEnvelope[map[string]any](t, got)
	public := call(f, "GET", "/v1/models", f.secret, "", "", false)
	var expected map[string]any
	if err := json.Unmarshal(public.Body.Bytes(), &expected); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(models, expected) {
		t.Fatalf("session/public model catalog mismatch: %#v %#v", models, expected)
	}
	for _, forbidden := range []string{"route-A", "routeRef", "provider", f.secret, `"hash"`} {
		if strings.Contains(got.Body.String(), forbidden) {
			t.Errorf("user model catalog exposed %s", forbidden)
		}
	}
	if got.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("session model response may be shared-cached")
	}
}
