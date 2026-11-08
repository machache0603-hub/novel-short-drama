package models

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"backend/internal/pkg/response"
)

func TestResolvedUserModelIsGuardedAndDiagnosticsArePrivate(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { calls.Add(1); w.WriteHeader(418) }))
	defer server.Close()
	r := &Registry{Users: []UserModel{{ID: "own", OwnerID: 7, Base: server.URL, Key: "do-not-leak", Model: "text"}}}
	_, _, err := r.Resolve("user:own", 7).Generate(context.Background(), "", "test")
	if err == nil || calls.Load() != 0 {
		t.Fatal("registry selected an unsafe transport", err)
	}
	w := httptest.NewRecorder()
	response.Error(w, err)
	for _, secret := range []string{"127.0.0.1", "418", "do-not-leak", "blocked network", "resolve"} {
		if strings.Contains(w.Body.String(), secret) {
			t.Fatalf("diagnostic leaked: %s", secret)
		}
	}
	if _, ok := r.Resolve("user:own", 8).(UnavailableModelProvider); !ok {
		t.Fatal("cross-user model resolved")
	}
}
