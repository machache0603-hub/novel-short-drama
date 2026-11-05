package admin

import (
	"bytes"
	"context"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/middleware"
	"backend/internal/modules/asset"
	"backend/internal/pkg/ctxutil"
)

func TestUserViewAssetPreviewKeepsOwnerScopeAndOriginal(t *testing.T) {
	mod, err := asset.New(t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	owner := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 7, Role: "user"})
	var original bytes.Buffer
	if err := png.Encode(&original, image.NewRGBA(image.Rect(0, 0, 1024, 768))); err != nil {
		t.Fatal(err)
	}
	files, err := mod.Service().Upload(owner, "", []asset.UploadFile{{RelPath: "原图.png", Data: original.Bytes()}}, "")
	if err != nil {
		t.Fatal(err)
	}
	id := files[0].ID
	data := http.NewServeMux()
	mod.RegisterRoutes(data)
	view := http.NewServeMux()
	RegisterUserViewRoutes(view, data, func(_ context.Context, id int64) error {
		if id != 7 && id != 8 {
			t.Fatalf("unexpected owner %d", id)
		}
		return nil
	})
	endpoint := middleware.RequireAdmin(view)
	request := func(method, target, role, etag string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, target, nil)
		if role != "" {
			req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: 1, Role: role}))
		}
		if etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
		rec := httptest.NewRecorder()
		endpoint.ServeHTTP(rec, req)
		return rec
	}
	url := "/api/admin/users/7/view/assets/" + id + "/preview?size=512"
	preview := request(http.MethodGet, url, "admin", "")
	if preview.Code != http.StatusOK {
		t.Fatalf("preview status %d: %s", preview.Code, preview.Body.String())
	}
	config, _, err := image.DecodeConfig(bytes.NewReader(preview.Body.Bytes()))
	if err != nil || config.Width != 512 || config.Height != 384 {
		t.Fatalf("preview dimensions %dx%d: %v", config.Width, config.Height, err)
	}
	etag := preview.Header().Get("ETag")
	if etag == "" || !strings.Contains(preview.Header().Get("Cache-Control"), "private") {
		t.Fatalf("missing private cache validator: %v", preview.Header())
	}
	if rec := request(http.MethodGet, url, "admin", etag); rec.Code != http.StatusNotModified {
		t.Fatalf("owner conditional response %d", rec.Code)
	}
	for _, tc := range []struct {
		name, method, target, role string
		status                     int
	}{
		{"anonymous", http.MethodGet, url, "", http.StatusUnauthorized},
		{"ordinary user", http.MethodGet, url, "user", http.StatusForbidden},
		{"other owner", http.MethodGet, strings.Replace(url, "/users/7/", "/users/8/", 1), "admin", http.StatusNotFound},
		{"mutation", http.MethodDelete, "/api/admin/users/7/view/assets/" + id, "admin", http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := request(tc.method, tc.target, tc.role, etag)
			if rec.Code != tc.status {
				t.Fatalf("status %d, want %d: %s", rec.Code, tc.status, rec.Body.String())
			}
			if rec.Header().Get("ETag") != "" || bytes.Equal(rec.Body.Bytes(), preview.Body.Bytes()) {
				t.Fatal("preview cache or data leaked outside selected owner")
			}
		})
	}
	full := request(http.MethodGet, "/api/admin/users/7/view/assets/"+id+"/raw", "admin", "")
	if full.Code != http.StatusOK || !bytes.Equal(full.Body.Bytes(), original.Bytes()) {
		t.Fatal("admin full viewer must still receive original bytes")
	}
}
