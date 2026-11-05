package videoapi

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"time"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

func adminError(w http.ResponseWriter, err error) {
	e := safeError(err)
	response.Error(w, &errs.Error{Code: 10001, Message: e.Message, Status: e.Status})
}
func requireAdmin(w http.ResponseWriter, r *http.Request) bool {
	u, ok := ctxutil.CurrentUser(r.Context())
	if !ok || u.Role != "admin" {
		response.Error(w, errs.Forbidden(10003, "需要管理员权限"))
		return false
	}
	return true
}

type modelListing struct {
	Models []Alias `json:"models"`
	Routes []Route `json:"routes"`
}

func (m *Module) models(ctx context.Context) (modelListing, error) {
	routes, err := m.engine.Routes(ctx)
	if err != nil {
		return modelListing{}, err
	}
	if routes == nil {
		routes = []Route{}
	}
	result := modelListing{Models: []Alias{}, Routes: routes}
	err = m.repo.access(ctx, false, func(s *state) error {
		for _, alias := range s.Aliases {
			result.Models = append(result.Models, alias)
		}
		return nil
	})
	sort.Slice(result.Models, func(i, j int) bool { return result.Models[i].ID < result.Models[j].ID })
	return result, err
}
func (m *Module) adminModels(w http.ResponseWriter, r *http.Request) {
	if !requireAdmin(w, r) {
		return
	}
	result, err := m.models(r.Context())
	if err != nil {
		adminError(w, err)
		return
	}
	response.OK(w, result)
}
func (m *Module) adminSync(w http.ResponseWriter, r *http.Request) {
	if !requireAdmin(w, r) {
		return
	}
	routes, err := m.engine.Routes(r.Context())
	if err != nil {
		adminError(w, err)
		return
	}
	sort.Slice(routes, func(i, j int) bool { return routes[i].Ref < routes[j].Ref })
	err = m.repo.access(r.Context(), true, func(s *state) error {
		exists := map[string]bool{}
		for _, alias := range s.Aliases {
			exists[alias.RouteRef] = true
		}
		for _, route := range routes {
			if exists[route.Ref] {
				continue
			}
			id := strings.ToLower(strings.ReplaceAll(route.Model, " ", "-"))
			if !aliasPattern.MatchString(id) {
				id = "seedance-" + digest([]byte(route.Ref))[:12]
			}
			if _, used := s.Aliases[id]; used {
				id = id[:min(len(id), 60)] + "-" + digest([]byte(route.Ref))[:12]
			}
			if _, used := s.Aliases[id]; used {
				continue // Never reassign an existing public identifier.
			}
			now := time.Now().UTC().Format(time.RFC3339)
			s.Aliases[id] = Alias{ID: id, Name: route.Name, RouteRef: route.Ref, Enabled: true, CreatedAt: now, UpdatedAt: now}
			exists[route.Ref] = true
		}
		return nil
	})
	if err != nil {
		adminError(w, err)
		return
	}
	m.adminModels(w, r)
}

type aliasInput struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	RouteRef string `json:"routeRef"`
	Enabled  bool   `json:"enabled"`
}

func (m *Module) saveAlias(ctx context.Context, id string, input aliasInput, create bool) (Alias, error) {
	input.Name = strings.TrimSpace(input.Name)
	if !aliasPattern.MatchString(id) || input.Name == "" || len([]rune(input.Name)) > 100 {
		return Alias{}, apiError(400, "invalid_model", "模型 ID 只能包含字母、数字、点、下划线与连字符；名称为 1 至 100 字。")
	}
	if !create && input.ID != "" && input.ID != id {
		return Alias{}, apiError(400, "immutable_model_id", "公开模型 ID 不可修改，请新建映射。")
	}
	routes, err := m.engine.Routes(ctx)
	if err != nil {
		return Alias{}, err
	}
	found := false
	for _, route := range routes {
		if route.Ref == input.RouteRef {
			found = true
		}
	}
	var alias Alias
	err = m.repo.access(ctx, true, func(s *state) error {
		old, exists := s.Aliases[id]
		if create && exists {
			return apiError(409, "model_exists", "公开模型 ID 已存在。")
		}
		if !create && !exists {
			return apiError(404, "model_not_found", "公开模型不存在。")
		}
		// A missing old route can still be disabled without replacing it.
		if !found && (input.Enabled || create || input.RouteRef != old.RouteRef) {
			return apiError(400, "route_unavailable", "请选择当前可用的 Seedance 模型路由组。")
		}
		now := time.Now().UTC().Format(time.RFC3339)
		alias = Alias{ID: id, Name: input.Name, RouteRef: input.RouteRef, Enabled: input.Enabled, CreatedAt: old.CreatedAt, UpdatedAt: now}
		if create {
			alias.CreatedAt = now
		}
		s.Aliases[id] = alias
		return nil
	})
	return alias, err
}
func (m *Module) adminCreateAlias(w http.ResponseWriter, r *http.Request) {
	if !requireAdmin(w, r) {
		return
	}
	var req aliasInput
	if err := decodeJSON(w, r, &req); err != nil {
		adminError(w, err)
		return
	}
	alias, err := m.saveAlias(r.Context(), req.ID, req, true)
	if err != nil {
		adminError(w, err)
		return
	}
	response.OK(w, alias)
}
func (m *Module) adminUpdateAlias(w http.ResponseWriter, r *http.Request) {
	if !requireAdmin(w, r) {
		return
	}
	var req aliasInput
	if err := decodeJSON(w, r, &req); err != nil {
		adminError(w, err)
		return
	}
	alias, err := m.saveAlias(r.Context(), r.PathValue("id"), req, false)
	if err != nil {
		adminError(w, err)
		return
	}
	response.OK(w, alias)
}
func (m *Module) adminKeys(w http.ResponseWriter, r *http.Request) {
	if !requireAdmin(w, r) {
		return
	}
	keys := []Key{}
	if err := m.repo.access(r.Context(), false, func(s *state) error {
		for _, key := range s.Keys {
			keys = append(keys, key.Key)
		}
		return nil
	}); err != nil {
		adminError(w, err)
		return
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i].CreatedAt > keys[j].CreatedAt })
	response.OK(w, keys)
}
func (m *Module) createKey(ctx context.Context, name string, owner int64) (Key, string, error) {
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 100 || owner <= 0 {
		return Key{}, "", apiError(400, "invalid_key", "请填写 1 至 100 字的密钥名称和有效用户 ID。")
	}
	if _, err := m.users.CheckUser(ctx, owner); err != nil {
		return Key{}, "", apiError(400, "account_unavailable", "用户不存在或已停用。")
	}
	secret, err := randomID("sk-", 32)
	if err != nil {
		return Key{}, "", err
	}
	id, err := randomID("key_", 12)
	if err != nil {
		return Key{}, "", err
	}
	key := Key{ID: id, Name: name, UserID: owner, Prefix: secret[:11], CreatedAt: time.Now().UTC().Format(time.RFC3339)}
	err = m.repo.access(ctx, true, func(s *state) error {
		active, ownerActive := 0, 0
		for _, key := range s.Keys {
			if key.RevokedAt == "" {
				active++
				if key.UserID == owner {
					ownerActive++
				}
			}
		}
		if ownerActive >= maxOwnerActiveKeys {
			return apiError(429, "owner_key_limit", "每个账户最多保留 20 个有效 API Key，请先撤销不再使用的密钥。")
		}
		if active >= 2000 {
			return apiError(429, "key_limit", "有效 API Key 数量已达上限，请先撤销不再使用的密钥。")
		}
		s.Keys[id] = keyRecord{Key: key, Hash: digest([]byte(secret))}
		return nil
	})
	if err != nil {
		return Key{}, "", err
	}
	return key, secret, nil
}
func (m *Module) adminCreateKey(w http.ResponseWriter, r *http.Request) {
	if !requireAdmin(w, r) {
		return
	}
	var req struct {
		Name   string `json:"name"`
		UserID int64  `json:"userId"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		adminError(w, err)
		return
	}
	key, secret, err := m.createKey(r.Context(), req.Name, req.UserID)
	if err != nil {
		adminError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	response.OK(w, map[string]any{"key": key, "secret": secret})
}
func (m *Module) adminRevokeKey(w http.ResponseWriter, r *http.Request) {
	if !requireAdmin(w, r) {
		return
	}
	var result Key
	err := m.repo.access(r.Context(), true, func(s *state) error {
		key, exists := s.Keys[r.PathValue("id")]
		if !exists {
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
