package admin

import (
	"backend/internal/pkg/ctxutil"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestViewAgentWhitelistKeepsActorAndProtectsUserWrites(t *testing.T) {
	id := strings.Repeat("a", 32)
	for _, test := range []struct {
		method, path string
		allowed      bool
	}{{"GET", "/api/agent/skills", true}, {"POST", "/api/agent/threads", true}, {"POST", "/api/agent/threads/" + id + "/messages", true}, {"POST", "/api/agent/threads/" + id + "/tool-results", true}, {"DELETE", "/api/agent/threads/" + id, true}, {"PUT", "/api/agent/threads/" + id, false}, {"POST", "/api/agent/generate", false}, {"PUT", "/api/admin/agent/settings", false}, {"POST", "/api/wallet/redeem", false}, {"POST", "/api/workflows/x/run", false}} {
		if allowedViewRequest(test.method, test.path) != test.allowed {
			t.Fatal(test)
		}
	}
	mux := http.NewServeMux()
	RegisterUserViewRoutes(mux, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		actor, ok := ctxutil.ViewActor(r.Context())
		target, _ := ctxutil.CurrentUser(r.Context())
		if !ok || actor.ID != 9 || target.ID != 7 || !ctxutil.IsReadOnly(r.Context()) {
			t.Error("actor/target boundary")
		}
		w.WriteHeader(204)
	}), func(context.Context, int64) error { return nil })
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 9, Role: "admin"})
	req := httptest.NewRequest("POST", "/api/admin/users/7/view/agent/threads", nil).WithContext(ctx)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != 204 {
		t.Fatal(w.Code, w.Body.String())
	}
}
