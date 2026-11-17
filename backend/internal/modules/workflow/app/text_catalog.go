package app

import (
	"context"
	"fmt"
	"strings"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
)

func (s *service) DiscoverTextModels(ctx context.Context, req domain.TextCatalogRequest) (domain.TextCatalogDTO, error) {
	out := domain.TextCatalogDTO{Models: []domain.TextCatalogModel{}}
	u, err := workflowUser(ctx)
	if err != nil {
		return out, err
	}
	if u.Role != "admin" || ctxutil.IsReadOnly(ctx) {
		return out, errs.Forbidden(10005, "只有管理员可查询上游模型目录，代看会话不可使用")
	}
	base, key := strings.TrimRight(strings.TrimSpace(req.Base), "/"), strings.TrimSpace(req.Key)
	if req.ProviderID != "" && key == "" {
		// 不向修改后的地址发送已保存的 Key，避免编辑连接时将旧凭据带给另一主机。
		s.textProviders.mu.Lock()
		for _, p := range s.textProviders.managed {
			if p.ID == req.ProviderID && strings.TrimRight(p.Base, "/") == base {
				key = p.Key
				break
			}
		}
		s.textProviders.mu.Unlock()
	}
	if validateUserModelBase(base) != nil || key == "" || strings.ContainsAny(key, "\r\n") {
		return out, errs.InvalidParam(10002, "请填写公网 HTTPS 的 API 根地址和有效 Key；修改地址后须重新填写 Key")
	}
	return s.listTextCatalog(ctx, base, key, req.Protocol, req.Gateway)
}

// DiscoverMyTextModels 读取本人模型连接的上游目录：只读、不写配置、不返回 Key、不产生本站计费。
// 代看会话不可使用；Key 留空时只沿用本人同一连接、同一地址下已保存的 Key。
func (s *service) DiscoverMyTextModels(ctx context.Context, req domain.UserTextCatalogRequest) (domain.TextCatalogDTO, error) {
	out := domain.TextCatalogDTO{Models: []domain.TextCatalogModel{}}
	u, err := workflowUser(ctx)
	if err != nil {
		return out, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return out, errs.Forbidden(10005, "代看会话不可查询模型目录")
	}
	base, key := strings.TrimRight(strings.TrimSpace(req.Base), "/"), strings.TrimSpace(req.Key)
	if key == "" && strings.TrimSpace(req.ConnectionID) != "" && s.models != nil {
		key = s.models.ConnectionKey(u.ID, req.ConnectionID, base)
	}
	if validateUserModelBase(base) != nil || key == "" || strings.ContainsAny(key, "\r\n") {
		return out, errs.InvalidParam(10002, "请填写公网 HTTPS 的 API 地址和有效 Key；修改地址后须重新填写 Key")
	}
	return s.listTextCatalog(ctx, base, key, req.Protocol, req.Gateway)
}

func (s *service) listTextCatalog(ctx context.Context, base, key, protocol, gateway string) (domain.TextCatalogDTO, error) {
	out := domain.TextCatalogDTO{Models: []domain.TextCatalogModel{}}
	settings := ai.Settings{Protocol: ai.Protocol(protocol), Gateway: ai.Gateway(gateway)}
	if protocol == "" || settings.Validate() != nil {
		return out, errs.InvalidParam(10002, "请选择有效的接口协议与网关类型")
	}
	var catalog *ai.ModelCatalog
	if s.textProviders != nil {
		catalog = s.textProviders.catalog
	}
	if catalog == nil {
		catalog = ai.NewModelCatalog(nil)
	}
	result, err := catalog.List(ctx, ai.Endpoint{Base: base, Key: key, Settings: settings})
	if err != nil {
		return out, errs.InvalidParam(10002, fmt.Sprintf("获取模型失败：%s", err))
	}
	out.Truncated, out.Notice = result.Truncated, result.Notice
	for _, item := range result.Models {
		out.Models = append(out.Models, domain.TextCatalogModel{ID: item.ID, Name: item.Name})
	}
	return out, nil
}
