package app

import (
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestManagedVideoLifecycle(t *testing.T) {
	r := &videoModelRegistry{managedStore: &videoProviderStore{Path: filepath.Join(t.TempDir(), "providers.json")}}
	p := managedVideoProvider{Name: "Z line", Base: "https://api.example.org", Key: "test-private-key", Models: []string{"seedance-2.0-z"}, Enabled: true}
	v, err := r.saveManaged(context.Background(), "", p)
	if err != nil {
		t.Fatal(err)
	}
	if v.Enabled || len(r.List()) != 0 {
		t.Fatal("new provider must be disabled")
	}
	if err = r.enableManaged(context.Background(), v.ID, true); err != nil {
		t.Fatal(err)
	}
	list := r.List()
	if len(list) != 1 || list[0].Protocol != seedance.Protocol || !list[0].Ready {
		t.Fatal(list)
	}
	data, _ := json.Marshal(list)
	admin, _ := json.Marshal(r.adminList())
	if strings.Contains(string(data), p.Key) || strings.Contains(string(admin), p.Key) {
		t.Fatal("key leak")
	}
	p.Key = ""
	p.Name = "renamed"
	if _, err = r.saveManaged(context.Background(), v.ID, p); err != nil {
		t.Fatal(err)
	}
	if r.managed[0].Key != "test-private-key" || r.List()[0].Ref != list[0].Ref {
		t.Fatal("key/ref changed")
	}
	loaded, err := r.managedStore.Load(context.Background())
	if err != nil || len(loaded) != 1 || loaded[0].Key != "test-private-key" {
		t.Fatal(loaded, err)
	}
	if err = r.enableManaged(context.Background(), v.ID, false); err != nil {
		t.Fatal(err)
	}
	if len(r.List()) != 0 || videoConfigError(context.Background(), r.Resolve(list[0].Ref)) == nil {
		t.Fatal("disabled provider callable")
	}
}
func TestAdminVideoGuardAndPublicLinks(t *testing.T) {
	user := ctxutil.User{ID: 17, Role: "user"}
	reader := &referenceAssetReader{owner: 17, deny: "foreign"}
	links := newVideoAssetLinks(reader)
	module := &Module{svc: &service{videoModels: &videoModelRegistry{}, videoLinks: links}}
	mux := http.NewServeMux()
	module.RegisterAdminRoutes(mux)
	module.RegisterPublicMediaRoutes(mux)
	req := httptest.NewRequest("GET", "/api/admin/video-providers", nil).WithContext(ctxutil.WithCurrentUser(context.Background(), user))
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	if w.Code != 403 {
		t.Fatal(w.Code)
	}
	raw, err := links.link(ctxutil.WithCurrentUser(context.Background(), user), "https://app.example.org", "owned")
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(raw)
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", u.RequestURI(), nil))
	if w.Code != 200 || w.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatal(w.Code)
	}
	for _, path := range []string{u.RequestURI() + "x", "/api/video-reference/file?token=bad"} {
		w = httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 404 {
			t.Fatal("invalid signature accepted")
		}
	}
	foreign, _ := links.link(ctxutil.WithCurrentUser(context.Background(), user), "https://app.example.org", "foreign")
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", foreign, nil))
	if w.Code != 404 {
		t.Fatal("ownership check skipped")
	}
}

func TestManagedProviderValidationAndPersistenceFailure(t *testing.T) {
	r := &videoModelRegistry{managedStore: &videoProviderStore{Path: filepath.Join(t.TempDir(), "missing", "providers.json")}}
	p := managedVideoProvider{Name: "test", Base: "https://api.example.org", Key: "secret", Models: []string{"seedance-2.5"}}
	if _, err := r.saveManaged(context.Background(), "", p); err == nil || len(r.managed) != 0 {
		t.Fatal("failed save changed registry")
	}
	r.managedStore.Path = filepath.Join(t.TempDir(), "providers.json")
	for _, base := range []string{"http://example.org", "https://localhost", "https://127.0.0.1", "https://example.org/api/v1/video-tasks"} {
		p.Base = base
		if _, err := r.saveManaged(context.Background(), "", p); err == nil {
			t.Fatal("invalid base accepted", base)
		}
	}
	p.Base = "https://api.example.org"
	p.Key = ""
	if _, err := r.saveManaged(context.Background(), "", p); err == nil {
		t.Fatal("empty key accepted")
	}
}

func TestVideoAssetLinkExpiryAndRestart(t *testing.T) {
	links := newVideoAssetLinks(&referenceAssetReader{owner: 17})
	for _, expires := range []int64{time.Now().Add(-time.Minute).Unix(), time.Now().Add(2 * time.Hour).Unix()} {
		data, _ := json.Marshal(mediaGrant{User: 17, Asset: "image", Expires: expires})
		payload := base64.RawURLEncoding.EncodeToString(data)
		token := payload + "." + base64.RawURLEncoding.EncodeToString(links.sign(payload))
		w := httptest.NewRecorder()
		links.serve(w, httptest.NewRequest("GET", "/api/video-reference/file?token="+token, nil))
		if w.Code != 404 {
			t.Fatal("expired/future token accepted")
		}
	}
	raw, _ := links.link(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 17}), "https://app.example.org", "image")
	w := httptest.NewRecorder()
	newVideoAssetLinks(&referenceAssetReader{owner: 17}).serve(w, httptest.NewRequest("GET", raw, nil))
	if w.Code != 404 {
		t.Fatal("restart should invalidate token")
	}
}
