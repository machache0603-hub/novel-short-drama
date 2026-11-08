package admin

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"backend/internal/modules/wallet"
	"backend/internal/pkg/ctxutil"
)

func TestUserViewRoutesAreTargetedAndReadOnly(t *testing.T) {
	var gotPath string
	var gotUser int64
	downstream := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		user, _ := ctxutil.CurrentUser(r.Context())
		gotUser = user.ID
		w.WriteHeader(http.StatusNoContent)
	})
	mux := http.NewServeMux()
	RegisterUserViewRoutes(mux, downstream, func(_ context.Context, id int64) error {
		if id != 7 {
			t.Errorf("unexpected target id %d", id)
		}
		return nil
	})

	request := httptest.NewRequest(http.MethodGet, "/api/admin/users/7/view/workflows/wf-1?preview=1", nil)
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent || gotPath != "/api/workflows/wf-1" || gotUser != 7 {
		t.Fatalf("targeted read = status %d path %q user %d", response.Code, gotPath, gotUser)
	}

	response = httptest.NewRecorder()
	mux.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/admin/users/7/view/workflows", nil))
	if response.Code != http.StatusForbidden {
		t.Fatalf("mutation status = %d, want 403", response.Code)
	}
}

func TestUserViewWalletIsReadOnly(t *testing.T) {
	resolve := func(_ context.Context, id int64) error {
		if id != 7 {
			t.Fatalf("unexpected target user %d", id)
		}
		return nil
	}
	walletMod, err := wallet.New(t.TempDir(), nil, resolve)
	if err != nil {
		t.Fatal(err)
	}
	data := http.NewServeMux()
	walletMod.RegisterRoutes(data)
	mux := http.NewServeMux()
	RegisterUserViewRoutes(mux, data, resolve)
	for _, tc := range []struct {
		method string
		path   string
		status int
	}{
		{http.MethodGet, "wallet", http.StatusOK},
		{http.MethodGet, "workspace/tree", http.StatusForbidden},
		{http.MethodGet, "workspace/file?path=test.md", http.StatusForbidden},
		{http.MethodGet, "workspace/search?q=test", http.StatusForbidden},
		{http.MethodPost, "wallet/redeem", http.StatusForbidden},
		{http.MethodPost, "admin/users/7/wallet", http.StatusForbidden},
		{http.MethodGet, "admin/wallet/codes", http.StatusForbidden},
		{http.MethodGet, "admin/users/8/wallet", http.StatusForbidden},
	} {
		t.Run(tc.method+"/"+tc.path, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, "/api/admin/users/7/view/"+tc.path, nil)
			req = req.WithContext(ctxutil.WithCurrentUser(req.Context(), ctxutil.User{ID: 1, Role: "admin"}))
			res := httptest.NewRecorder()
			mux.ServeHTTP(res, req)
			if res.Code != tc.status {
				t.Fatalf("status %d, want %d: %s", res.Code, tc.status, res.Body.String())
			}
		})
	}
}
