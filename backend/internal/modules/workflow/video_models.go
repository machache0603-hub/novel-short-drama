package workflow

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"
)

// PlatformVideo 平台视频服务商配置(由 main.go 从 config 转换注入,消费者定义结构)。
type PlatformVideo struct {
	Name     string   // 展示名
	Protocol string   // 协议(driver 标识,见 videoDrivers)
	Base     string   // 接口地址
	Key      string   // API Key,为空时该服务商的模型走内置模拟
	Models   []string // 模型 id 列表
}

// userVideoModel 用户自配置的视频模型(key 明文只存本地数据文件,接口返回时打码)。
type userVideoModel struct {
	ID       string `json:"id"`
	OwnerID  int64  `json:"ownerId"`
	Name     string `json:"name"`
	Protocol string `json:"protocol"`
	Base     string `json:"base"`
	Model    string `json:"model"`
	Key      string `json:"key"`
}

// userVideoModelStore 用户自配置视频模型的持久化接口;文件与 PostgreSQL 两种实现。
type userVideoModelStore interface {
	Load() ([]userVideoModel, error)
	Save(ownerID int64, users []userVideoModel) error
}

// fileUserVideoModelStore dataDir/video-models.json(key 明文,0600 权限)。
type fileUserVideoModelStore struct {
	path string
}

func newFileUserVideoModelStore(dataDir string) *fileUserVideoModelStore {
	return &fileUserVideoModelStore{path: filepath.Join(dataDir, "video-models.json")}
}

func (s *fileUserVideoModelStore) Load() ([]userVideoModel, error) {
	data, err := os.ReadFile(s.path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, fmt.Errorf("read video models config: %w", err)
	}
	var users []userVideoModel
	if err := json.Unmarshal(data, &users); err != nil {
		return nil, fmt.Errorf("parse video models config: %w", err)
	}
	return users, nil
}

func (s *fileUserVideoModelStore) Save(_ int64, users []userVideoModel) error {
	data, err := json.MarshalIndent(users, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal video models config: %w", err)
	}
	if err := os.WriteFile(s.path, data, 0o600); err != nil {
		return fmt.Errorf("write video models config: %w", err)
	}
	return nil
}

// pgUserVideoModelStore user_video_models 表;整表读写(用户视频模型数量很小)。
type pgUserVideoModelStore struct {
	pool *pgxpool.Pool
}

func newPGUserVideoModelStore(pool *pgxpool.Pool) *pgUserVideoModelStore {
	return &pgUserVideoModelStore{pool: pool}
}

func (s *pgUserVideoModelStore) Load() ([]userVideoModel, error) {
	rows, err := s.pool.Query(context.Background(),
		`SELECT user_id, model_id, name, protocol, base, model, api_key FROM user_video_models ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("list user video models: %w", err)
	}
	defer rows.Close()
	var users []userVideoModel
	for rows.Next() {
		var u userVideoModel
		if err := rows.Scan(&u.OwnerID, &u.ID, &u.Name, &u.Protocol, &u.Base, &u.Model, &u.Key); err != nil {
			return nil, fmt.Errorf("scan user video model: %w", err)
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list user video models: %w", err)
	}
	return users, nil
}

func (s *pgUserVideoModelStore) Save(ownerID int64, users []userVideoModel) error {
	ctx := context.Background()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("save user video models: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `DELETE FROM user_video_models WHERE user_id = $1`, ownerID); err != nil {
		return fmt.Errorf("save user video models: %w", err)
	}
	for _, u := range users {
		if u.OwnerID != ownerID {
			continue
		}
		if _, err := tx.Exec(ctx,
			`INSERT INTO user_video_models (user_id, model_id, name, protocol, base, model, api_key) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
			u.OwnerID, u.ID, u.Name, u.Protocol, u.Base, u.Model, u.Key); err != nil {
			return fmt.Errorf("save user video model %s: %w", u.ID, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("save user video models: %w", err)
	}
	return nil
}

// videoModelRegistry 汇总可用视频模型:内置模拟、平台服务商(VIDEO_PROVIDER_* 配置)
// 与用户自配置,并按节点的模型引用(mock / platform:<服务商>:<id> / user:<id>)解析出执行器。
// 结构与文本模型的 modelRegistry 对称,但解析目标是 videoGenerator。
type videoModelRegistry struct {
	mu        sync.Mutex
	store     userVideoModelStore
	platforms []PlatformVideo
	users     []userVideoModel
}

func newVideoModelRegistry(store userVideoModelStore, platforms []PlatformVideo) (*videoModelRegistry, error) {
	users, err := store.Load()
	if err != nil {
		return nil, err
	}
	return &videoModelRegistry{store: store, platforms: platforms, users: users}, nil
}

func (r *videoModelRegistry) persistLocked(ownerID int64) error {
	return r.store.Save(ownerID, r.users)
}

func (r *videoModelRegistry) dto(u userVideoModel) VideoModelDTO {
	return VideoModelDTO{
		ID: u.ID, Ref: "user:" + u.ID, Name: u.Name, Source: "user",
		Protocol: u.Protocol, Base: u.Base, Model: u.Model, KeyMasked: maskKey(u.Key),
	}
}

// List 全部可选视频模型,顺序:内置模拟 → 各平台服务商 → 用户自配置。
func (r *videoModelRegistry) List(ownerIDs ...int64) []VideoModelDTO {
	ownerID := modelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []VideoModelDTO{{Ref: "mock", Name: "内置模拟(视频)", Source: "builtin", Protocol: videoProtocolMock}}
	for _, p := range r.platforms {
		for _, id := range p.Models {
			name := p.Name + " · " + id
			if p.Key == "" && !strings.EqualFold(p.Protocol, videoProtocolMock) {
				name += "(未配置 Key,走模拟)"
			}
			out = append(out, VideoModelDTO{
				Ref: "platform:" + p.Name + ":" + id, Name: name, Source: "platform",
				Protocol: p.Protocol, Model: id, Base: p.Base,
			})
		}
	}
	for _, u := range r.users {
		if u.OwnerID == ownerID {
			out = append(out, r.dto(u))
		}
	}
	return out
}

// validateVideoModelReq 校验用户自配置视频模型:协议必须已登记;
// mock 之外的协议接口地址必须是可信的公网 HTTPS 地址(防 SSRF,复用文本模型的校验)。
func validateVideoModelReq(req UserVideoModelReq) (name, protocol, base, model string, err error) {
	name = strings.TrimSpace(req.Name)
	protocol = strings.ToLower(strings.TrimSpace(req.Protocol))
	base = strings.TrimSpace(req.Base)
	model = strings.TrimSpace(req.Model)
	if _, ok := videoDrivers[protocol]; !ok || name == "" || model == "" {
		return "", "", "", "", ErrInvalidVideoModel
	}
	if protocol != videoProtocolMock && validateUserModelBase(base) != nil {
		return "", "", "", "", ErrInvalidVideoModel
	}
	return name, protocol, base, model, nil
}

func (r *videoModelRegistry) Create(req UserVideoModelReq, ownerIDs ...int64) (VideoModelDTO, error) {
	ownerID := modelOwner(ownerIDs)
	name, protocol, base, model, err := validateVideoModelReq(req)
	if err != nil {
		return VideoModelDTO{}, err
	}
	u := userVideoModel{
		ID: "vm_" + randHex(4), OwnerID: ownerID, Name: name,
		Protocol: protocol, Base: base, Model: model, Key: strings.TrimSpace(req.Key),
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.users = append(r.users, u)
	if err := r.persistLocked(ownerID); err != nil {
		return VideoModelDTO{}, err
	}
	return r.dto(u), nil
}

// Update 更新用户视频模型;Key 传空表示保持原值不变。
func (r *videoModelRegistry) Update(id string, req UserVideoModelReq, ownerIDs ...int64) (VideoModelDTO, error) {
	ownerID := modelOwner(ownerIDs)
	name, protocol, base, model, err := validateVideoModelReq(req)
	if err != nil {
		return VideoModelDTO{}, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.users {
		if r.users[i].OwnerID != ownerID || r.users[i].ID != id {
			continue
		}
		r.users[i].Name, r.users[i].Protocol, r.users[i].Base, r.users[i].Model = name, protocol, base, model
		if k := strings.TrimSpace(req.Key); k != "" {
			r.users[i].Key = k
		}
		if err := r.persistLocked(ownerID); err != nil {
			return VideoModelDTO{}, err
		}
		return r.dto(r.users[i]), nil
	}
	return VideoModelDTO{}, ErrVideoModelNotFound
}

func (r *videoModelRegistry) Delete(id string, ownerIDs ...int64) error {
	ownerID := modelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.users {
		if r.users[i].OwnerID == ownerID && r.users[i].ID == id {
			r.users = append(r.users[:i], r.users[i+1:]...)
			return r.persistLocked(ownerID)
		}
	}
	return ErrVideoModelNotFound
}

// Resolve 按节点的模型引用解析视频执行器;引用无效或缺 Key 时回落到默认/模拟。
func (r *videoModelRegistry) Resolve(ref string, ownerIDs ...int64) videoGenerator {
	ownerID := modelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	switch {
	case ref == "" || ref == "mock":
		return mockVideoProvider{}
	case strings.HasPrefix(ref, "platform:"):
		if name, model, ok := strings.Cut(strings.TrimPrefix(ref, "platform:"), ":"); ok {
			for _, p := range r.platforms {
				if p.Name == name {
					return newVideoGenerator(p.Protocol, p.Base, p.Key, model)
				}
			}
		}
		return r.defaultLocked()
	case strings.HasPrefix(ref, "user:"):
		id := strings.TrimPrefix(ref, "user:")
		for _, u := range r.users {
			if u.OwnerID == ownerID && u.ID == id {
				return newVideoGenerator(u.Protocol, u.Base, u.Key, u.Model)
			}
		}
		return r.defaultLocked()
	default:
		return r.defaultLocked()
	}
}

// defaultLocked 默认执行器:第一家配了 Key 的服务商的第一个模型,否则内置模拟。
func (r *videoModelRegistry) defaultLocked() videoGenerator {
	for _, p := range r.platforms {
		if p.Key != "" && len(p.Models) > 0 {
			return newVideoGenerator(p.Protocol, p.Base, p.Key, p.Models[0])
		}
	}
	return mockVideoProvider{}
}

/* ---------- service 层的视频模型能力 ---------- */

func (s *service) VideoModels(ctx context.Context) (VideoModelsResp, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return VideoModelsResp{}, err
	}
	return VideoModelsResp{List: s.videoModels.List(u.ID), Protocols: videoProtocols()}, nil
}

func (s *service) CreateVideoModel(ctx context.Context, req UserVideoModelReq) (VideoModelDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return VideoModelDTO{}, err
	}
	return s.videoModels.Create(req, u.ID)
}

func (s *service) UpdateVideoModel(ctx context.Context, id string, req UserVideoModelReq) (VideoModelDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return VideoModelDTO{}, err
	}
	return s.videoModels.Update(id, req, u.ID)
}

func (s *service) DeleteVideoModel(ctx context.Context, id string) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	return s.videoModels.Delete(id, u.ID)
}

// videoProviderFor 按节点的视频模型引用解析执行器(测试可经 resolveVideo 替换)。
func (s *service) videoProviderFor(ctx context.Context, ref string) videoGenerator {
	if s.resolveVideo != nil {
		return s.resolveVideo(ref)
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return mockVideoProvider{}
	}
	return s.videoModels.Resolve(ref, u.ID)
}
