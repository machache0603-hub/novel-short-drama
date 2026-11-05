package app

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"testing/synctest"
)

func TestRouteDeleteRequiresAdminAndCurrentRevision(t *testing.T) {
	s, group := routeFixture(t)
	mux := http.NewServeMux()
	(&Module{svc: s}).registerRouteAdmin(mux)
	for _, tc := range []struct {
		name   string
		ctx    context.Context
		body   string
		status int
	}{
		{"anonymous", context.Background(), `{"revision":1}`, http.StatusForbidden},
		{"user", testWorkflowContext(), `{"revision":1}`, http.StatusForbidden},
		{"missing revision", concurrencyAdminContext(), `{}`, http.StatusBadRequest},
		{"stale revision", concurrencyAdminContext(), `{"revision":2}`, http.StatusBadRequest},
		{"current revision", concurrencyAdminContext(), `{"revision":1}`, http.StatusOK},
		{"already deleted", concurrencyAdminContext(), `{"revision":1}`, http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			res := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodDelete, "/api/admin/model-routes/"+group.ID, strings.NewReader(tc.body)).WithContext(tc.ctx)
			mux.ServeHTTP(res, req)
			if res.Code != tc.status {
				t.Fatalf("status %d: %s", res.Code, res.Body.String())
			}
			if tc.name != "current revision" && tc.name != "already deleted" && len(s.routes.List()) != 1 {
				t.Fatal("rejected request removed group")
			}
		})
	}
	if len(s.routes.List()) != 0 {
		t.Fatal("deleted group remains active")
	}
	reloaded := &routeRegistry{Path: s.routes.Path}
	if err := reloaded.Load(context.Background()); err != nil || len(reloaded.List()) != 0 {
		t.Fatal("delete not persisted", err, reloaded.List())
	}
}

func TestRouteDeletePreservesOtherGroupsAndRejectsStaleResults(t *testing.T) {
	s, original := routeFixture(t)
	other := original
	other.ID, other.Model = "", "gpt-image-2-stable"
	other, err := s.routes.Save(context.Background(), other)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.routes.Delete(context.Background(), original.ID, original.Revision); err != nil {
		t.Fatal(err)
	}
	for _, success := range []bool{true, false} {
		if err := s.routes.Record(context.Background(), original, "a", !success, success, "late result"); err != nil {
			t.Fatal(err)
		}
	}
	reloaded := &routeRegistry{Path: s.routes.Path}
	if err := reloaded.Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(reloaded.List(), []modelRoute{other}) {
		t.Fatal("other group changed or deleted route recreated", reloaded.List())
	}
	if _, err := s.routes.Save(context.Background(), original); err == nil {
		t.Fatal("stale edit recreated deleted group")
	}
}

func TestRouteDeletePersistenceFailureKeepsGroup(t *testing.T) {
	s, original := routeFixture(t)
	s.routes.Path = filepath.Join(t.TempDir(), "missing", "routes.json")
	if err := s.routes.Delete(context.Background(), original.ID, original.Revision); err == nil {
		t.Fatal("expected persistence failure")
	}
	if !reflect.DeepEqual(s.routes.List(), []modelRoute{original}) {
		t.Fatal("failed write changed live configuration")
	}
}

func TestRouteDeleteRefusesQueuedAndAcceptedGeneration(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s, g := routeFixture(t)
		s.slots = newExecutionSlots(RunLimitsDTO{PerUser: 1, PerProvider: 1})
		release, err := s.slots.acquireProvider(context.Background(), "https://a.example.com")
		if err != nil {
			t.Fatal(err)
		}
		done := make(chan error, 1)
		calls := 0
		go func() {
			done <- s.executeRoute(context.Background(), "image", g.Model, func(c context.Context, _ routeTarget) error {
				calls++
				if err := s.routes.Delete(c, g.ID, g.Revision); err == nil {
					t.Error("running route deleted")
				}
				return nil
			})
		}()
		synctest.Wait()
		if err := s.routes.Delete(context.Background(), g.ID, g.Revision); err == nil {
			t.Fatal("queued route deleted")
		}
		release()
		if err := <-done; err != nil || calls != 1 {
			t.Fatal(err, calls)
		}
		if err := s.routes.Delete(context.Background(), g.ID, g.Revision); err != nil {
			t.Fatal("completed route cannot be deleted", err)
		}
	})
}

func TestRouteDeleteDoesNotFallbackFromLegacyTextReference(t *testing.T) {
	s, original := routeFixture(t)
	s.resolve = nil
	registry, err := newModelRegistry(newFileUserModelStore(t.TempDir()), []PlatformAI{{Name: "legacy", Base: "https://provider.example.com", Key: "fixture-secret", Models: []string{"text-model"}}})
	if err != nil {
		t.Fatal(err)
	}
	s.models = registry
	group := original
	group.ID, group.Kind, group.Model = "", "text", "text-model"
	group, err = s.routes.Save(context.Background(), group)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.routes.Delete(context.Background(), group.ID, group.Revision); err != nil {
		t.Fatal(err)
	}
	for _, ref := range []string{"", "platform:legacy:text-model", "platform:text-model", "managed:a:text-model", "route-text:text-model"} {
		if _, unavailable := s.providerFor(testWorkflowContext(), ref).(unavailableModelProvider); !unavailable {
			t.Fatal("removed route fell back to a provider", ref)
		}
	}
}
