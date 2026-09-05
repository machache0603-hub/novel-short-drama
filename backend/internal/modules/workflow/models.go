package workflow

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"
)

// PlatformAI 平台服务商配置(由 main.go 从 config 转换注入,消费者定义结构)。
type PlatformAI struct {
	Name   string   // 展示名
	Base   string   // OpenAI 兼容接口地址
	Key    string   // API Key,为空时该服务商的模型走内置模拟
	Models []string // 模型 id 列表
	Legacy bool     // 单服务商写法:模型引用沿用旧格式 platform:<model>
}

// userModel 用户自配置的模型(key 明文只存本地数据文件,接口返回时打码)。
type userModel struct {
	ID      string `json:"id"`
	OwnerID int64  `json:"ownerId"`
	Name    string `json:"name"`
	Base    string `json:"base"`
	Model   string `json:"model"`
	Key     string `json:"key"`
}

// userModelStore 用户自配置模型的持久化接口;文件与 PostgreSQL 两种实现。
type userModelStore interface {
	Load() ([]userModel, error)
	Save(ownerID int64, users []userModel) error
}

// fileUserModelStore dataDir/models.json(key 明文,0600 权限)。
type fileUserModelStore struct {
	path          string
	legacyOwnerID int64
}

func newFileUserModelStore(dataDir string, ownerIDs ...int64) *fileUserModelStore {
	ownerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		ownerID = ownerIDs[0]
	}
	return &fileUserModelStore{path: filepath.Join(dataDir, "models.json"), legacyOwnerID: ownerID}
}

func (s *fileUserModelStore) Load() ([]userModel, error) {
	data, err := os.ReadFile(s.path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, fmt.Errorf("read models config: %w", err)
	}
	var users []userModel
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

func (s *fileUserModelStore) Save(_ int64, users []userModel) error {
	data, err := json.MarshalIndent(users, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal models config: %w", err)
	}
	if err := os.WriteFile(s.path, data, 0o600); err != nil {
		return fmt.Errorf("write models config: %w", err)
	}
	return nil
}

// pgUserModelStore user_models 表;整表读写(用户模型数量很小)。
type pgUserModelStore struct {
	pool          *pgxpool.Pool
	legacyOwnerID int64
}

func newPGUserModelStore(pool *pgxpool.Pool, ownerIDs ...int64) *pgUserModelStore {
	ownerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		ownerID = ownerIDs[0]
	}
	return &pgUserModelStore{pool: pool, legacyOwnerID: ownerID}
}

func (s *pgUserModelStore) Load() ([]userModel, error) {
	rows, err := s.pool.Query(context.Background(),
		`SELECT user_id, model_id, name, base, model, api_key FROM user_models ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("list user models: %w", err)
	}
	defer rows.Close()
	var users []userModel
	for rows.Next() {
		var u userModel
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

func (s *pgUserModelStore) Save(ownerID int64, users []userModel) error {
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

// modelRegistry 汇总可用模型:内置模拟、平台服务商(.env 配置,可多家)与用户自配置,
// 并按节点的模型引用(mock / platform:<服务商>:<id> / user:<id>)解析出执行器。
type modelRegistry struct {
	mu        sync.Mutex
	store     userModelStore
	platforms []PlatformAI
	users     []userModel
}

func newModelRegistry(store userModelStore, platforms []PlatformAI) (*modelRegistry, error) {
	users, err := store.Load()
	if err != nil {
		return nil, err
	}
	return &modelRegistry{store: store, platforms: platforms, users: users}, nil
}

func (r *modelRegistry) persistLocked(ownerID int64) error {
	return r.store.Save(ownerID, r.users)
}

func maskKey(k string) string {
	if k == "" {
		return ""
	}
	if len(k) <= 8 {
		return "****"
	}
	return k[:4] + "****" + k[len(k)-3:]
}

// List 全部可选模型,顺序:内置模拟 → 各平台服务商 → 用户自配置。
func modelOwner(ownerIDs []int64) int64 {
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		return ownerIDs[0]
	}
	return 1
}

func (r *modelRegistry) List(ownerIDs ...int64) []ModelDTO {
	ownerID := modelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []ModelDTO{{Ref: "mock", Name: "内置模拟", Source: "builtin"}}
	for _, p := range r.platforms {
		for _, id := range p.Models {
			ref := "platform:" + p.Name + ":" + id
			if p.Legacy {
				ref = "platform:" + id
			}
			name := p.Name + " · " + id
			if p.Key == "" {
				name += "(未配置 Key,走模拟)"
			}
			out = append(out, ModelDTO{Ref: ref, Name: name, Source: "platform", Model: id, Base: p.Base})
		}
	}
	for _, u := range r.users {
		if u.OwnerID != ownerID {
			continue
		}
		out = append(out, ModelDTO{
			ID: u.ID, Ref: "user:" + u.ID, Name: u.Name, Source: "user",
			Base: u.Base, Model: u.Model, KeyMasked: maskKey(u.Key),
		})
	}
	return out
}

func (r *modelRegistry) Create(req UserModelReq, ownerIDs ...int64) (ModelDTO, error) {
	ownerID := modelOwner(ownerIDs)
	name, base, model := strings.TrimSpace(req.Name), strings.TrimSpace(req.Base), strings.TrimSpace(req.Model)
	if name == "" || model == "" || validateUserModelBase(base) != nil {
		return ModelDTO{}, ErrInvalidModel
	}
	u := userModel{ID: "m_" + randHex(4), OwnerID: ownerID, Name: name, Base: base, Model: model, Key: strings.TrimSpace(req.Key)}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.users = append(r.users, u)
	if err := r.persistLocked(ownerID); err != nil {
		return ModelDTO{}, err
	}
	return ModelDTO{ID: u.ID, Ref: "user:" + u.ID, Name: u.Name, Source: "user", Base: u.Base, Model: u.Model, KeyMasked: maskKey(u.Key)}, nil
}

// Update 更新用户模型;Key 传空表示保持原值不变。
func (r *modelRegistry) Update(id string, req UserModelReq, ownerIDs ...int64) (ModelDTO, error) {
	ownerID := modelOwner(ownerIDs)
	name, base, model := strings.TrimSpace(req.Name), strings.TrimSpace(req.Base), strings.TrimSpace(req.Model)
	if name == "" || model == "" || validateUserModelBase(base) != nil {
		return ModelDTO{}, ErrInvalidModel
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.users {
		if r.users[i].OwnerID != ownerID || r.users[i].ID != id {
			continue
		}
		r.users[i].Name, r.users[i].Base, r.users[i].Model = name, base, model
		if k := strings.TrimSpace(req.Key); k != "" {
			r.users[i].Key = k
		}
		if err := r.persistLocked(ownerID); err != nil {
			return ModelDTO{}, err
		}
		u := r.users[i]
		return ModelDTO{ID: u.ID, Ref: "user:" + u.ID, Name: u.Name, Source: "user", Base: u.Base, Model: u.Model, KeyMasked: maskKey(u.Key)}, nil
	}
	return ModelDTO{}, ErrModelNotFound
}

func (r *modelRegistry) Delete(id string, ownerIDs ...int64) error {
	ownerID := modelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.users {
		if r.users[i].OwnerID == ownerID && r.users[i].ID == id {
			r.users = append(r.users[:i], r.users[i+1:]...)
			return r.persistLocked(ownerID)
		}
	}
	return ErrModelNotFound
}

// Resolve 按节点的模型引用解析执行器;引用无效或缺 Key 时回落到默认/模拟。
func (r *modelRegistry) Resolve(ref string, ownerIDs ...int64) AIProvider {
	ownerID := modelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	switch {
	case ref == "mock":
		return mockProvider{}
	case strings.HasPrefix(ref, "platform:"):
		rest := strings.TrimPrefix(ref, "platform:")
		// 新格式 platform:<服务商>:<模型>
		if name, model, ok := strings.Cut(rest, ":"); ok {
			for _, p := range r.platforms {
				if p.Name == name {
					return platformProviderFor(p, model)
				}
			}
		}
		// 旧格式 platform:<模型>:按模型 id 在各服务商中查找
		for _, p := range r.platforms {
			for _, m := range p.Models {
				if m == rest {
					return platformProviderFor(p, m)
				}
			}
		}
		return r.defaultLocked()
	case strings.HasPrefix(ref, "user:"):
		id := strings.TrimPrefix(ref, "user:")
		for _, u := range r.users {
			if u.OwnerID == ownerID && u.ID == id {
				if u.Key == "" {
					return mockProvider{}
				}
				return newUserHTTPProvider(u.Base, u.Key, u.Model)
			}
		}
		return r.defaultLocked()
	default:
		return r.defaultLocked()
	}
}

func validateUserModelBase(base string) error {
	u, err := url.Parse(strings.TrimSpace(base))
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
		return ErrInvalidModel
	}
	host := strings.ToLower(u.Hostname())
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return ErrInvalidModel
	}
	if ip := net.ParseIP(host); ip != nil && !isPublicAIIP(ip) {
		return ErrInvalidModel
	}
	return nil
}

func platformProviderFor(p PlatformAI, model string) AIProvider {
	if p.Key == "" {
		return mockProvider{}
	}
	return newHTTPProvider(p.Base, p.Key, model)
}

// defaultLocked 默认执行器:第一家配了 Key 的服务商的第一个模型,否则内置模拟。
func (r *modelRegistry) defaultLocked() AIProvider {
	for _, p := range r.platforms {
		if p.Key != "" && len(p.Models) > 0 {
			return newHTTPProvider(p.Base, p.Key, p.Models[0])
		}
	}
	return mockProvider{}
}
