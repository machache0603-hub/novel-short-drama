package app

import (
	"context"
	"slices"
	"strings"
	"sync"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/rating"
)

// PlatformVideo 平台视频服务商配置(由 main.go 从 config 转换注入,消费者定义结构)。
type PlatformVideo struct {
	Name     string   // 展示名
	Protocol string   // 协议(driver 标识,见 internal/task/video/generator.go)
	Base     string   // 接口地址
	Key      string   // API Key,真实视频驱动缺少密钥时拒绝生成
	Models   []string // 模型 id 列表
}

// videoModelRegistry 汇总平台服务商(VIDEO_PROVIDER_* 配置)与用户自配置的真实视频模型，
// 按节点的模型引用(platform:<服务商>:<id> / user:<id>)解析出执行器；旧模拟配置仅保留存储。
// 结构与文本模型的 modelRegistry 对称,但解析目标是 videoGenerator。
type videoModelRegistry struct {
	catalogSyncing map[string]bool
	routes         *routeRegistry
	managed        []managedVideoProvider
	managedStore   *videoProviderStore
	mu             sync.Mutex
	store          userVideoModelStore
	platforms      []PlatformVideo
	users          []userVideoModel
	resolver       netguard.Resolver
}

func newVideoModelRegistry(store userVideoModelStore, platforms []PlatformVideo, resolvers ...netguard.Resolver) (*videoModelRegistry, error) {
	users, err := store.Load()
	if err != nil {
		return nil, err
	}
	r := &videoModelRegistry{store: store, platforms: platforms, users: users}
	if len(resolvers) > 0 {
		r.resolver = resolvers[0]
	}
	return r, nil
}

func (r *videoModelRegistry) persistLocked(ownerID int64) error {
	return r.store.Save(ownerID, r.users)
}

func (r *videoModelRegistry) dto(u userVideoModel) VideoModelDTO {
	return videoModelReadiness(VideoModelDTO{
		ID: u.ID, Ref: "user:" + u.ID, Name: u.Name, Source: "user",
		Protocol: u.Protocol, Base: u.Base, Model: u.Model, KeyMasked: maskKey(u.Key),
	}, u.Key)
}

func videoModelReadiness(dto VideoModelDTO, key string) VideoModelDTO {
	return videoGeneratorReadiness(dto, newVideoGenerator(dto.Protocol, dto.Base, key, dto.Model))
}

func videoGeneratorReadiness(dto VideoModelDTO, generator videoGenerator) VideoModelDTO {
	if provider, ok := generator.(interface {
		Modes() ([]contract.VideoModeDTO, string)
	}); ok {
		dto.Modes, dto.DefaultMode = provider.Modes()
	}
	err := videoConfigError(context.Background(), generator)
	dto.Ready = err == nil
	if err != nil {
		dto.ConfigError = err.Error()
	}
	return dto
}

// List 全部可选真实视频模型,顺序:各平台服务商 → 用户自配置。
func (r *videoModelRegistry) List(ownerIDs ...int64) []VideoModelDTO {
	ownerID := modelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]VideoModelDTO, 0)
	for _, p := range r.platforms {
		if isMockVideoProtocol(p.Protocol) {
			continue
		}
		for _, id := range p.Models {
			name := p.Name + " · " + id
			if p.Key == "" {
				name += "(未配置 Key,不可生成)"
			}
			out = append(out, videoModelReadiness(VideoModelDTO{
				Ref: "platform:" + p.Name + ":" + id, Name: name, Source: "platform",
				Protocol: strings.ToLower(strings.TrimSpace(p.Protocol)), Model: id, Base: p.Base,
			}, p.Key))
		}
	}
	for _, p := range r.managed {
		if !p.Enabled {
			continue
		}
		for _, id := range p.Models {
			if _, grouped := r.routes.Find("video", id); grouped {
				continue
			}
			protocol := p.Protocol
			if protocol == "" {
				protocol = seedance.Protocol
			}
			dto := managedVideoReadiness(p, VideoModelDTO{Ref: "managed:" + p.ID + ":" + id, Name: p.Name + " · " + id, Source: "platform", Protocol: protocol, Model: id, Base: p.Base})
			ready := p.PublicBase != "" || p.Protocol == yihong.Protocol
			dto.ReferenceReady = &ready
			out = append(out, dto)
		}
	}
	for _, g := range r.routes.List() {
		if g.Kind != "video" || !g.Enabled {
			continue
		}
		ready := false
		refReady := false
		prices := []*modelPrice{}
		var selected *managedVideoProvider
		var unavailable *managedVideoProvider
		for _, m := range sortedMembers(g) {
			if m.Blocked {
				continue
			}
			for _, p := range r.managed {
				if p.ID == m.Provider && p.Enabled && slices.Contains(p.Models, g.Model) && p.Key != "" {
					if unavailable == nil {
						copy := p
						unavailable = &copy
					}
					if miaowuRuntimeError(p, g.Model) != nil {
						continue
					}
					ready = true
					if selected == nil {
						copy := p
						selected = &copy
						refReady = p.PublicBase != "" || p.Protocol == yihong.Protocol
					}
					prices = append(prices, priceForModel(p.Prices, g.Model))
				}
			}
		}
		dto := VideoModelDTO{Ref: "route-video:" + g.Model, Name: g.Name, Icon: g.Icon, Model: g.Model, Protocol: seedance.Protocol, Source: "platform"}
		if selected == nil {
			selected = unavailable
		}
		if selected != nil {
			if selected.Protocol != "" {
				dto.Protocol = selected.Protocol
			}
			dto.Base = selected.Base
			dto = managedVideoReadiness(*selected, dto)
			dto.Base = ""
		}
		dto.Price = modelDisplayPrice(prices)
		dto.RequestPrice = requestPriceOnly(dto.Price)
		dto.Ready = g.Enabled && ready && dto.Ready
		dto.ReferenceReady = &refReady
		if !dto.Ready && dto.ConfigError == "" {
			dto.ConfigError = "路由组没有可用服务商"
		}
		out = append(out, dto)
	}
	for _, u := range r.users {
		if u.OwnerID == ownerID && !isMockVideoProtocol(u.Protocol) {
			out = append(out, r.dto(u))
		}
	}
	if r.routes != nil {
		out = slices.DeleteFunc(out, func(m VideoModelDTO) bool { return !strings.HasPrefix(m.Ref, "route-video:") })
	}
	return out
}

// validateVideoModelReq 校验用户自配置视频模型:协议必须对外开放;
// 接口地址必须是可信的公网 HTTPS 地址(防 SSRF,复用文本模型的校验)。
func validateVideoModelReq(req UserVideoModelReq) (name, protocol, base, model string, err error) {
	name = strings.TrimSpace(req.Name)
	protocol = strings.ToLower(strings.TrimSpace(req.Protocol))
	base = strings.TrimSpace(req.Base)
	model = strings.TrimSpace(req.Model)
	if protocol == seedance.Protocol || !slices.Contains(videoProtocols(), protocol) || name == "" || model == "" {
		return "", "", "", "", ErrInvalidVideoModel
	}
	if validateUserModelBase(base) != nil {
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
	if err := videoConfigError(context.Background(), newVideoGenerator(protocol, base, u.Key, model)); err != nil {
		return VideoModelDTO{}, invalidVideoConfiguration(err)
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
		key := r.users[i].Key
		if k := strings.TrimSpace(req.Key); k != "" {
			key = k
		}
		if err := videoConfigError(context.Background(), newVideoGenerator(protocol, base, key, model)); err != nil {
			return VideoModelDTO{}, invalidVideoConfiguration(err)
		}
		r.users[i].Name, r.users[i].Protocol, r.users[i].Base, r.users[i].Model, r.users[i].Key = name, protocol, base, model, key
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

// Resolve 按节点的模型引用解析视频执行器；真实驱动缺 Key 时明确报错。
// 未选择模型或引用旧模拟配置时明确拒绝，不自动切换到付费模型。
func (r *videoModelRegistry) Resolve(ref string, ownerIDs ...int64) videoGenerator {
	ownerID := modelOwner(ownerIDs)
	r.mu.Lock()
	defer r.mu.Unlock()
	switch {
	case ref == "":
		return unavailableVideoGenerator{err: ErrVideoModelRequired}
	case ref == "mock":
		return unavailableVideoGenerator{}
	case strings.HasPrefix(ref, "managed:"):
		if id, model, ok := strings.Cut(strings.TrimPrefix(ref, "managed:"), ":"); ok {
			for _, p := range r.managed {
				if p.ID == id && p.Enabled && slices.Contains(p.Models, model) {
					return managedVideoGenerator(p, model, r.resolver)
				}
			}
		}
		return unavailableVideoGenerator{}
	case strings.HasPrefix(ref, "platform:"):
		if name, model, ok := strings.Cut(strings.TrimPrefix(ref, "platform:"), ":"); ok {
			for _, p := range r.platforms {
				if p.Name == name && slices.Contains(p.Models, model) && !isMockVideoProtocol(p.Protocol) {
					return newVideoGenerator(p.Protocol, p.Base, p.Key, model, r.resolver)
				}
			}
		}
		return unavailableVideoGenerator{}
	case strings.HasPrefix(ref, "user:"):
		id := strings.TrimPrefix(ref, "user:")
		for _, u := range r.users {
			if u.OwnerID == ownerID && u.ID == id && !isMockVideoProtocol(u.Protocol) {
				return newVideoGenerator(u.Protocol, u.Base, u.Key, u.Model, r.resolver)
			}
		}
		return unavailableVideoGenerator{}
	default:
		return unavailableVideoGenerator{}
	}
}

/* ---------- service 层的视频模型能力 ---------- */

func (s *service) VideoModels(ctx context.Context) (VideoModelsResp, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return VideoModelsResp{}, err
	}
	personal, err := s.browserModels(ctx)
	if err != nil {
		return VideoModelsResp{}, err
	}
	canvas, err := s.canvasVideoModels(ctx)
	if err != nil {
		return VideoModelsResp{}, err
	}
	personal = append(personal, canvas...)
	list := append(personal, s.videoModels.List(u.ID)...)
	for i := range list {
		if strings.HasPrefix(list[i].Ref, "route-video:") {
			_, targets := s.routeCandidates("video", list[i].Model)
			prices := make([]*modelPrice, 0, len(targets))
			for _, t := range targets {
				prices = append(prices, t.Price)
			}
			list[i].PriceDescription = s.retailDescription(ctx, list[i].Ref, "video", prices)
		} else if list[i].Source == "user" && list[i].PriceDescription == nil {
			d := rating.Description{Status: "own", Label: "自有渠道 · 不扣本站余额"}
			list[i].PriceDescription = &d
		}
	}
	return VideoModelsResp{List: list, Protocols: videoProtocols()}, nil
}

func (s *service) CreateVideoModel(ctx context.Context, req UserVideoModelReq) (VideoModelDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return VideoModelDTO{}, err
	}
	model, err := s.videoModels.Create(req, u.ID)
	if err != nil {
		return model, err
	}
	return s.describePersonalVideo(ctx, model), nil
}

func (s *service) UpdateVideoModel(ctx context.Context, id string, req UserVideoModelReq) (VideoModelDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return VideoModelDTO{}, err
	}
	model, err := s.videoModels.Update(id, req, u.ID)
	if err != nil {
		return model, err
	}
	return s.describePersonalVideo(ctx, model), nil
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
		return unavailableVideoGenerator{err: err}
	}
	if a := admissionFrom(ctx, "video"); a != nil {
		if !s.admissionMatches(a, ref) {
			return unavailableVideoGenerator{err: ErrInvalidVideoModel}
		}
		return routedVideo{s: s, model: a.group.Model}
	}
	if model, ok := routeModel(s.routedRef(ref, "video"), "video"); ok {
		return routedVideo{s, model}
	}
	if s.routes != nil {
		return unavailableVideoGenerator{err: ErrInvalidVideoModel}
	}
	return s.videoModels.Resolve(ref, u.ID)
}
