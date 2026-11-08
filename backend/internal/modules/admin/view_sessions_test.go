package admin

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestViewSessionIsReadOnlyScopedOneUseAndRevokedWithParent(t *testing.T) {
	parentValid := true
	visited := 0
	hash := sha256.Sum256([]byte("parent-secret"))
	public, protected := http.NewServeMux(), http.NewServeMux()
	resolve := func(_ context.Context, id int64) error {
		if id != 2 {
			return errors.New("missing")
		}
		return nil
	}
	validate := func(_ context.Context, tokenHash string) (ctxutil.User, error) {
		if !parentValid || tokenHash != hex.EncodeToString(hash[:]) {
			return ctxutil.User{}, errors.New("expired")
		}
		return ctxutil.User{ID: 1, Role: "admin"}, nil
	}
	downstream := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, _ := ctxutil.CurrentUser(r.Context())
		if u.ID != 2 || u.Role != "user" || !ctxutil.IsReadOnly(r.Context()) || ctxutil.AuthToken(r.Context()) != "" {
			t.Fatal("privileged context leaked")
		}
		visited++
		w.WriteHeader(204)
	})
	RegisterViewSessions(public, protected, downstream, resolve, validate, "https://app.example.com", true)
	adminCtx := ctxutil.WithAuthToken(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"}), "parent-secret")
	create := httptest.NewRecorder()
	protected.ServeHTTP(create, httptest.NewRequest("POST", "https://admin.example.com/api/admin/users/2/view-session", nil).WithContext(adminCtx))
	if create.Code != 200 {
		t.Fatal(create.Code)
	}
	var grant struct {
		Data struct{ ID, URL string } `json:"data"`
	}
	if err := json.Unmarshal(create.Body.Bytes(), &grant); err != nil {
		t.Fatal(err)
	}
	parsed, _ := url.Parse(grant.Data.URL)
	fragment, _ := url.ParseQuery(parsed.Fragment)
	token := fragment.Get("viewGrant")
	if strings.Contains(grant.Data.URL, "parent-secret") || token == "" {
		t.Fatal("invalid grant")
	}
	path := "/api/user-view/" + grant.Data.ID + "/"
	exchange := func(origin string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "https://app.example.com"+path+"session", strings.NewReader(`{"token":"`+token+`"}`))
		r.Header.Set("Origin", origin)
		public.ServeHTTP(w, r)
		return w
	}
	if w := exchange("https://evil.example.com"); w.Code != 403 {
		t.Fatal("foreign origin exchanged grant")
	}
	w := exchange("https://app.example.com")
	if w.Code != 200 {
		t.Fatal(w.Code)
	}
	cookies := w.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || !cookies[0].Secure || cookies[0].Path != path {
		t.Fatal("invalid scoped cookie")
	}
	if w := exchange("https://app.example.com"); w.Code != 404 {
		t.Fatal("one-use grant replayed")
	}
	call := func(method, rest string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(method, "https://app.example.com"+path+"data/"+rest, nil)
		r.AddCookie(cookies[0])
		r.Header.Set("Origin", "https://app.example.com")
		public.ServeHTTP(w, r)
		return w
	}
	if call("GET", "workflows").Code != 204 || visited != 1 {
		t.Fatal("view unavailable")
	}
	for _, rest := range []string{"admin/users", "remote/sessions", "users/logout"} {
		if call("GET", rest).Code != 403 {
			t.Fatal("escaped scope", rest)
		}
	}
	if call("POST", "workflows/foo/run").Code != 403 {
		t.Fatal("mutation allowed")
	}
	if call("POST", "workflows/foo/runs/run/outputs").Code != 204 {
		t.Fatal("read-only output POST blocked")
	}
	parentValid = false
	if call("GET", "workflows").Code != 401 {
		t.Fatal("parent logout did not revoke grant")
	}
}
func TestViewPathRejectsTraversalBeforeDownstream(t *testing.T) {
	for _, path := range []string{"workflows/../admin/users", "workflows/%2e%2e/admin/users", "workflows/%252e%252e/admin/users", "workflows/%25252e%25252e/admin/users", "workflows/./x", "workflows\\..\\x", "workflows/\x00/x"} {
		if _, ok := cleanViewPath(path); ok {
			t.Fatal("accepted traversal", path)
		}
	}
	if got, ok := cleanViewPath("workflows//example"); !ok || got != "/api/workflows/example" {
		t.Fatal("not normalized", got)
	}
}
