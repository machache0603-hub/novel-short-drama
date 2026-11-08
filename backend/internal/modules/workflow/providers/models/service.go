package models

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/providers/ai"

	"github.com/jackc/pgx/v5/pgxpool"
)

// PlatformAI 平台服务商配置(由 main.go 从 config 转换注入,消费者定义结构)。
type PlatformAI struct {
	Name   string   // 展示名
	Base   string   // OpenAI 兼容接口地址
	Key    string   // API Key,为空时该服务商的模型拒绝执行
	Models []string // 模型 id 列表
	Legacy bool     // 单服务商写法:模型引用沿用旧格式 platform:<model>
}

// ManagedPlatform is an administrator-managed text provider. It is kept
// separate from PlatformAI so the existing environment-based configuration
// remains source-compatible and keeps its legacy model references.
type ManagedPlatform struct {
	ID      string
	Name    string
	Base    string
	Key     string
	Models  []string
	Enabled bool
}

// UserModel 用户自配置的模型(key 明文只存本地数据文件,接口返回时打码)。
type UserModel struct {
	ID      string `json:"id"`
	OwnerID int64  `json:"ownerId"`
	Name    string `json:"name"`
	Base    string `json:"base"`
	Model   string `json:"model"`
	Key     string `json:"key"`
}

// UserModelStore 用户自配置模型的持久化接口;文件与 PostgreSQL 两种实现。
type UserModelStore interface {
	Load() ([]UserModel, error)
	Save(ownerID int64, users []UserModel) error
}

// FileUserModelStore dataDir/models.json(key 明文,0600 权限)。
type FileUserModelStore struct {
	path          string
	legacyOwnerID int64
}

func NewFileUserModelStore(dataDir string, ownerIDs ...int64) *FileUserModelStore {
	ownerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		ownerID = ownerIDs[0]
	}
	return &FileUserModelStore{path: filepath.Join(dataDir, "models.json"), legacyOwnerID: ownerID}
}

func (s *FileUserModelStore) Load() ([]UserModel, error) {
	data, err := os.ReadFile(s.path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, fmt.Errorf("read models config: %w", err)
	}
	var users []UserModel
	if err := json.Unmarshal(data, &users); err != nil {
		return nil, fmt.Errorf("parse models config: %w", err)
	}
	for i := range users {
		if users[i].OwnerID == 0 {
			users[i].OwnerID = s.legacyOwnerID
		}
	}
	return users, nil
}

func (s *FileUserModelStore) Save(_ int64, users []UserModel) error {
	data, err := json.MarshalIndent(users, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal models config: %w", err)
	}
	if err := os.WriteFile(s.path, data, 0o600); err != nil {
		return fmt.Errorf("write models config: %w", err)
	}
	return nil
}

// PGUserModelStore user_models 表;整表读写(用户模型数量很小)。
type PGUserModelStore struct {
	pool          *pgxpool.Pool
	legacyOwnerID int64
}

func NewPGUserModelStore(pool *pgxpool.Pool, ownerIDs ...int64) *PGUserModelStore {
	ownerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		ownerID = ownerIDs[0]
	}
	return &PGUserModelStore{pool: pool, legacyOwnerID: ownerID}
}

func (s *PGUserModelStore) Load() ([]UserModel, error) {
	rows, err := s.pool.Query(context.Background(),
		`SELECT user_id, model_id, name, base, model, api_key FROM user_models ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("list user models: %w", err)
	}
	defer rows.Close()
	var users []UserModel
	for rows.Next() {
		var u UserModel
		if err := rows.Scan(&u.OwnerID, &u.ID, &u.Name, &u.Base, &u.Model, &u.Key); err != nil {
			return nil, fmt.Errorf("scan user model: %w", err)
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list user models: %w", err)
	}
	return users, nil
}

func (s *PGUserModelStore) Save(ownerID int64, users []UserModel) error {
	ctx := context.Background()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("save user models: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `DELETE FROM user_models WHERE user_id = $1`, ownerID); err != nil {
		return fmt.Errorf("save user models: %w", err)
	}
	for _, u := range users {
		if u.OwnerID != ownerID {
			continue
		}
		if _, err := tx.Exec(ctx,
			`INSERT INTO user_models (user_id, model_id, name, base, model, api_key) VALUES ($1, $2, $3, $4, $5, $6)`,
			u.OwnerID, u.ID, u.Name, u.Base, u.Model, u.Key); err != nil {
			return fmt.Errorf("save user model %s: %w", u.ID, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("save user models: %w", err)
	}
	return nil
}

// Registry 汇总可用模型:平台服务商(.env 配置,可多家)与用户自配置,
// 并按节点的模型引用(mock / platform:<服务商>:<id> / user:<id>)解析出执行器。
type Registry struct {
	mu        sync.Mutex
	Store     UserModelStore
	Platforms []PlatformAI
	Users     []UserModel
	managed   []ManagedPlatform
}

func NewRegistry(store UserModelStore, platforms []PlatformAI) (*Registry, error) {
	users, err := store.Load()
	if err != nil {
		return nil, err
	}
	return &Registry{Store: store, Platforms: platforms, Users: users}, nil
}

func (r *Registry) persistLocked(ownerID int64) error {
	return r.Store.Save(ownerID, r.Users)
}

// SetManagedPlatforms replaces the administrator-managed providers and makes
// the new catalogue visible to model listing and execution atomically.
func (r *Registry) SetManagedPlatforms(platforms []ManagedPlatform) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.managed = cloneManagedPlatforms(platforms)
}

func (r *Registry) ManagedPlatforms() []ManagedPlatform {
	r.mu.Lock()
	defer r.mu.Unlock()
	return cloneManagedPlatforms(r.managed)
}

func MaskKey(k string) string {
	if k == "" {
		return ""
	}
	if len(k) <= 8 {
		return "****"
	}
	return k[:4] + "****" + k[len(k)-3:]
}

// List 全部可选模型,顺序:各平台服务商 → 用户自配置。
func ModelOwner(ownerIDs []int64) int64 {
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		return ownerIDs[0]
	}
	return 1
}

func (r *Registry) List(ownerIDs ...int64) []domain.ModelDTO {
	ownerID := ModelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]domain.ModelDTO, 0)
	for _, p := range r.Platforms {
		out = append(out, listPlatformModels(p)...)
	}
	for _, p := range r.managed {
		if p.Enabled && p.Key != "" {
			out = append(out, listPlatformModels(PlatformAI{Name: p.Name, Base: p.Base, Key: p.Key, Models: p.Models})...)
		}
	}
	for _, u := range r.Users {
		if u.OwnerID != ownerID {
			continue
		}
		out = append(out, domain.ModelDTO{
			ID: u.ID, Ref: "user:" + u.ID, Name: u.Name, Source: "user",
			Base: u.Base, Model: u.Model, KeyMasked: MaskKey(u.Key),
		})
	}
	return out
}

func (r *Registry) Create(req domain.UserModelReq, ownerIDs ...int64) (domain.ModelDTO, error) {
	ownerID := ModelOwner(ownerIDs)
	name, base, model := strings.TrimSpace(req.Name), strings.TrimSpace(req.Base), strings.TrimSpace(req.Model)
	if name == "" || model == "" || ValidateBase(base) != nil {
		return domain.ModelDTO{}, domain.ErrInvalidModel
	}
	u := UserModel{ID: "m_" + randomHex(4), OwnerID: ownerID, Name: name, Base: base, Model: model, Key: strings.TrimSpace(req.Key)}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.Users = append(r.Users, u)
	if err := r.persistLocked(ownerID); err != nil {
		return domain.ModelDTO{}, err
	}
	return domain.ModelDTO{ID: u.ID, Ref: "user:" + u.ID, Name: u.Name, Source: "user", Base: u.Base, Model: u.Model, KeyMasked: MaskKey(u.Key)}, nil
}

// Update 更新用户模型;Key 传空表示保持原值不变。
func (r *Registry) Update(id string, req domain.UserModelReq, ownerIDs ...int64) (domain.ModelDTO, error) {
	ownerID := ModelOwner(ownerIDs)
	name, base, model := strings.TrimSpace(req.Name), strings.TrimSpace(req.Base), strings.TrimSpace(req.Model)
	if name == "" || model == "" || ValidateBase(base) != nil {
		return domain.ModelDTO{}, domain.ErrInvalidModel
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.Users {
		if r.Users[i].OwnerID != ownerID || r.Users[i].ID != id {
			continue
		}
		r.Users[i].Name, r.Users[i].Base, r.Users[i].Model = name, base, model
		if k := strings.TrimSpace(req.Key); k != "" {
			r.Users[i].Key = k
		}
		if err := r.persistLocked(ownerID); err != nil {
			return domain.ModelDTO{}, err
		}
		u := r.Users[i]
		return domain.ModelDTO{ID: u.ID, Ref: "user:" + u.ID, Name: u.Name, Source: "user", Base: u.Base, Model: u.Model, KeyMasked: MaskKey(u.Key)}, nil
	}
	return domain.ModelDTO{}, domain.ErrModelNotFound
}

func (r *Registry) Delete(id string, ownerIDs ...int64) error {
	ownerID := ModelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.Users {
		if r.Users[i].OwnerID == ownerID && r.Users[i].ID == id {
			r.Users = append(r.Users[:i], r.Users[i+1:]...)
			return r.persistLocked(ownerID)
		}
	}
	return domain.ErrModelNotFound
}

// Resolve 按节点的模型引用解析执行器;引用无效或缺 Key 时明确拒绝；仅空引用使用默认真实模型。
func (r *Registry) Resolve(ref string, ownerIDs ...int64) ai.Provider {
	ownerID := ModelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	switch {
	case ref == "mock":
		return UnavailableModelProvider{}
	case strings.HasPrefix(ref, "platform:"):
		rest := strings.TrimPrefix(ref, "platform:")
		// 新格式 platform:<服务商>:<模型>
		if name, model, ok := strings.Cut(rest, ":"); ok {
			for _, p := range r.Platforms {
				if p.Name == name && containsModelID(p.Models, model) {
					return PlatformProviderFor(p, model)
				}
			}
		}
		// 旧格式 platform:<模型>:按模型 id 在各服务商中查找
		for _, p := range r.Platforms {
			for _, m := range p.Models {
				if m == rest {
					return PlatformProviderFor(p, m)
				}
			}
		}
		for _, p := range r.managed {
			if !p.Enabled {
				continue
			}
			platform := PlatformAI{Name: p.Name, Base: p.Base, Key: p.Key, Models: p.Models}
			if name, model, ok := strings.Cut(rest, ":"); ok && name == p.Name && containsModelID(p.Models, model) {
				return PlatformProviderFor(platform, model)
			}
			for _, model := range p.Models {
				if model == rest {
					return PlatformProviderFor(platform, model)
				}
			}
		}
		return UnavailableModelProvider{}
	case strings.HasPrefix(ref, "user:"):
		id := strings.TrimPrefix(ref, "user:")
		for _, u := range r.Users {
			if u.OwnerID == ownerID && u.ID == id {
				if u.Key == "" {
					return UnavailableModelProvider{}
				}
				return ai.NewUserHTTPProvider(u.Base, u.Key, u.Model)
			}
		}
		return UnavailableModelProvider{}
	default:
		if ref != "" {
			return UnavailableModelProvider{}
		}
		return r.defaultLocked()
	}
}

func ValidateBase(base string) error {
	u, err := url.Parse(strings.TrimSpace(base))
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
		return domain.ErrInvalidModel
	}
	host := strings.ToLower(u.Hostname())
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return domain.ErrInvalidModel
	}
	if ip := net.ParseIP(host); ip != nil && !ai.IsPublicIP(ip) {
		return domain.ErrInvalidModel
	}
	return nil
}

func PlatformProviderFor(p PlatformAI, model string) ai.Provider {
	if p.Key == "" {
		return UnavailableModelProvider{}
	}
	return ai.NewHTTPProvider(p.Base, p.Key, model)
}

// defaultLocked 默认执行器:第一家配了 Key 的服务商的第一个模型,否则拒绝执行。
func (r *Registry) defaultLocked() ai.Provider {
	for _, p := range r.Platforms {
		if p.Key != "" && len(p.Models) > 0 {
			return ai.NewHTTPProvider(p.Base, p.Key, p.Models[0])
		}
	}
	for _, p := range r.managed {
		if p.Enabled && p.Key != "" && len(p.Models) > 0 {
			return ai.NewHTTPProvider(p.Base, p.Key, p.Models[0])
		}
	}
	return UnavailableModelProvider{}
}

func listPlatformModels(p PlatformAI) []domain.ModelDTO {
	out := make([]domain.ModelDTO, 0, len(p.Models))
	for _, id := range p.Models {
		ref := "platform:" + p.Name + ":" + id
		if p.Legacy {
			ref = "platform:" + id
		}
		name := p.Name + " · " + id
		if p.Key == "" {
			name += "(未配置 Key，不可运行)"
		}
		out = append(out, domain.ModelDTO{Ref: ref, Name: name, Source: "platform", Model: id, Base: p.Base})
	}
	return out
}

func cloneManagedPlatforms(items []ManagedPlatform) []ManagedPlatform {
	out := make([]ManagedPlatform, len(items))
	for i, p := range items {
		out[i] = p
		out[i].Models = append([]string{}, p.Models...)
	}
	return out
}

// UnavailableModelProvider rejects obsolete mock references and missing credentials.
type UnavailableModelProvider struct{}

func (UnavailableModelProvider) Name() string { return "模型不可用" }
func (UnavailableModelProvider) Generate(context.Context, string, string) (string, int, error) {
	return "", 0, fmt.Errorf("请选择真实模型并配置 API Key；内置模拟已移除: %w", domain.ErrInvalidModel)
}
func containsModelID(models []string, target string) bool {
	for _, model := range models {
		if model == target {
			return true
		}
	}
	return false
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%x", make([]byte, n))
	}
	return hex.EncodeToString(b)
}
