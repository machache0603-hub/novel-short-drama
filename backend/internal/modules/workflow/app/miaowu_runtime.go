package app

import (
	"fmt"
	"slices"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/pkg/netguard"
)

// Each invocation owns a snapshot of the authenticated account's capabilities.
// A model with the same name on another account must never supply its schema.
func miaowuCatalogEntry(p managedVideoProvider, model string) *contract.CatalogVideoModel {
	for _, entry := range p.Catalog {
		if entry.Model != model {
			continue
		}
		out := contract.CloneCatalogVideoModel(entry)
		return &out
	}
	return nil
}

func miaowuRuntimeError(p managedVideoProvider, model string) error {
	if p.Protocol != miaowu.Protocol {
		return nil
	}
	if p.SyncedAt == "" {
		return fmt.Errorf("喵呜模型目录尚未同步，请管理员在视频服务商中同步上游模型")
	}
	entry := miaowuCatalogEntry(p, model)
	if entry == nil {
		return fmt.Errorf("喵呜上游已下架或当前账号无法使用模型 %s，请同步模型目录并选择可用型号", model)
	}
	if entry.Error != "" || len(entry.Modes) == 0 {
		return fmt.Errorf("喵呜模型 %s 的参数暂不兼容，请联系管理员：%s", model, entry.Error)
	}
	price, exists := p.Prices[model]
	if !exists || !slices.Contains(retailBillingModes(miaowu.Protocol), price.Mode) || price.Validate(price.Mode) != nil {
		return fmt.Errorf("喵呜模型 %s 的本站售价需要重新配置，请管理员设置本站计费方式与售价", model)
	}
	var resolutions []string
	if len(entry.ResolutionPrices) > 0 || len(price.ResolutionPrices) > 0 {
		for _, mode := range entry.Modes {
			for _, resolution := range mode.Resolutions {
				if !slices.Contains(resolutions, resolution) {
					resolutions = append(resolutions, resolution)
				}
			}
		}
	}
	if validateResolutionPrices(price, resolutions) != nil {
		return fmt.Errorf("喵呜模型 %s 的分辨率价格不完整，请管理员在模型价格中补全", model)
	}
	return nil
}

func managedVideoGenerator(p managedVideoProvider, model string, resolvers ...netguard.Resolver) videoGenerator {
	protocol := p.Protocol
	if protocol == "" {
		protocol = seedance.Protocol
	}
	if protocol != miaowu.Protocol {
		return newVideoGenerator(protocol, p.Base, p.Key, model, resolvers...)
	}
	if err := miaowuRuntimeError(p, model); err != nil {
		return unavailableVideoGenerator{err: err}
	}
	return miaowu.NewWithCatalog(p.Base, p.Key, model, miaowuCatalogEntry(p, model), resolvers...)
}

func managedVideoReadiness(p managedVideoProvider, dto VideoModelDTO) VideoModelDTO {
	if p.Protocol != miaowu.Protocol {
		return videoModelReadiness(dto, p.Key)
	}
	if entry := miaowuCatalogEntry(p, dto.Model); entry != nil {
		dto.Modes = entry.Modes
		dto.DefaultMode = "text"
	}
	dto.Ready = false
	if err := miaowuRuntimeError(p, dto.Model); err != nil {
		dto.ConfigError = err.Error()
		return dto
	}
	return videoGeneratorReadiness(dto, managedVideoGenerator(p, dto.Model))
}

func routeVideoGenerator(p routeTarget, model string, resolvers ...netguard.Resolver) videoGenerator {
	if p.Protocol == miaowu.Protocol {
		return miaowu.NewWithCatalog(p.Base, p.Key, model, p.Catalog, resolvers...)
	}
	return newVideoGenerator(p.Protocol, p.Base, p.Key, model, resolvers...)
}

func (s *service) videoRouteUnavailable(model string) error {
	g, exists := s.routes.Find("video", model)
	if !exists || !g.Enabled {
		return fmt.Errorf("视频路由组没有可用服务商")
	}
	s.videoModels.mu.Lock()
	defer s.videoModels.mu.Unlock()
	for _, member := range sortedMembers(g) {
		if member.Blocked {
			continue
		}
		for _, p := range s.videoModels.managed {
			if p.ID == member.Provider && p.Enabled && slices.Contains(p.Models, model) {
				if err := miaowuRuntimeError(p, model); err != nil {
					return err
				}
			}
		}
	}
	return fmt.Errorf("视频路由组没有可用服务商")
}
