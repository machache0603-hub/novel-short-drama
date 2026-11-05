package videoapi

import (
	"net/http"
	"sort"
	"strings"
	"time"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/response"
)

// API keys cannot create/reveal/revoke other API keys. This path requires a
// browser session established by the existing application Auth middleware.
func (m *Module) userSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Vary", "Cookie, Authorization")
		user, ok := ctxutil.CurrentUser(r.Context())
		token := ctxutil.AuthToken(r.Context())
		if !ok || user.ID <= 0 || token == "" || strings.HasPrefix(token, "sk-") {
			adminError(w, apiError(401, "session_required", "请登录后管理 API Key。"))
			return
		}
		if ctxutil.IsReadOnly(r.Context()) {
			adminError(w, apiError(403, "read_only_session", "只读访问不能管理 API Key。"))
			return
		}
		active, err := m.users.CheckUser(r.Context(), user.ID)
		if err != nil || active.ID != user.ID {
			adminError(w, apiError(403, "account_unavailable", "账户不存在或已停用。"))
			return
		}
		ctx := ctxutil.WithCurrentUser(r.Context(), active)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (m *Module) userKeys(w http.ResponseWriter, r *http.Request) {
	user, _ := ctxutil.CurrentUser(r.Context())
	keys := []Key{}
	if err := m.repo.access(r.Context(), false, func(s *state) error {
		for _, record := range s.Keys {
			if record.UserID == user.ID {
				keys = append(keys, record.Key)
			}
		}
		return nil
	}); err != nil {
		adminError(w, err)
		return
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].CreatedAt == keys[j].CreatedAt {
			return keys[i].ID < keys[j].ID
		}
		return keys[i].CreatedAt > keys[j].CreatedAt
	})
	response.OK(w, keys)
}

func (m *Module) userCreateKey(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		adminError(w, err)
		return
	}
	user, _ := ctxutil.CurrentUser(r.Context())
	key, secret, err := m.createKey(r.Context(), req.Name, user.ID)
	if err != nil {
		adminError(w, err)
		return
	}
	response.OK(w, map[string]any{"key": key, "secret": secret})
}

func (m *Module) userRevokeKey(w http.ResponseWriter, r *http.Request) {
	user, _ := ctxutil.CurrentUser(r.Context())
	var result Key
	err := m.repo.access(r.Context(), true, func(s *state) error {
		key, exists := s.Keys[r.PathValue("id")]
		if !exists || key.UserID != user.ID {
			return apiError(404, "key_not_found", "API Key 不存在。")
		}
		if key.RevokedAt == "" {
			key.RevokedAt = time.Now().UTC().Format(time.RFC3339)
			s.Keys[key.ID] = key
		}
		result = key.Key
		return nil
	})
	if err != nil {
		adminError(w, err)
		return
	}
	response.OK(w, result)
}

func (m *Module) userModels(w http.ResponseWriter, r *http.Request) {
	models, err := m.publicModels(r.Context())
	if err != nil {
		adminError(w, err)
		return
	}
	response.OK(w, models)
}
