package admin

import (
	"backend/internal/pkg/ctxutil"
	"context"
	"crypto/sha256"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestAgentViewSessionUsesVerifiedAdministrator(t *testing.T) {
	key := strings.Repeat("a", 64)
	valid := true
	sessions := &viewSessions{mu: sync.Mutex{}, items: map[string]viewSession{key: {adminID: 9, userID: 7, parentHash: "trusted", exchanged: true, cookieHash: sha256.Sum256([]byte("fixture-cookie")), expires: time.Now().Add(time.Hour)}}, origin: "https://app.example.com", resolve: func(context.Context, int64) error { return nil }, validate: func(_ context.Context, hash string) (ctxutil.User, error) {
		if !valid || hash != "trusted" {
			return ctxutil.User{}, errors.New("expired")
		}
		return ctxutil.User{ID: 9, Role: "admin"}, nil
	}, downstream: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		actor, ok := ctxutil.ViewActor(r.Context())
		target, _ := ctxutil.CurrentUser(r.Context())
		if !ok || actor.ID != 9 || target.ID != 7 || !ctxutil.IsReadOnly(r.Context()) || ctxutil.AuthToken(r.Context()) != "" {
			t.Error("unverified owner context")
		}
		w.WriteHeader(204)
	})}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/user-view/{session}/data/{rest...}", sessions.serve)
	call := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "https://app.example.com/api/user-view/"+key+"/data/agent/threads", nil)
		r.Header.Set("Origin", sessions.origin)
		r.AddCookie(&http.Cookie{Name: "qzt_readonly_view", Value: "fixture-cookie"})
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	if w := call(); w.Code != 204 {
		t.Fatal(w.Code, w.Body.String())
	}
	valid = false
	if w := call(); w.Code != 401 {
		t.Fatal("revoked parent", w.Code)
	}
}
