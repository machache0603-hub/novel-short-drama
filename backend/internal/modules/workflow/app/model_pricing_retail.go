package app

import (
	"context"
	"slices"
	"strings"

	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/internal/task/video/minimax_h3"
	"backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
)

// Retail configuration is local, including for first-time prices. Procurement
// quotes belong to the independent catalog/reference endpoints.
func accountPricingRows(_ context.Context, p pricingAccount) []modelPricingRow {
	rows := make([]modelPricingRow, 0, len(p.Models))
	for _, model := range p.Models {
		row := modelPricingRow{Model: model, Mode: "unknown", Price: priceForModel(p.Prices, model), BillingModes: retailBillingModes(p.Protocol), Notice: "本站售价独立设置；上游参考价获取失败不影响保存。按 Token 计费须有实际输入、输出用量，缺少时待核对。"}
		switch p.Protocol {
		case "text":
			row.Mode = "per_token"
			row.TextOutput = textModelOutputDefaults(p.Base, 0)
		case imagegen.ProtocolTasks:
			if model == "gpt-image-2" || model == "gpt-image-2.5-flare" || model == "gpt-image-2.5-sunburst" {
				row.Mode = "per_request"
			}
			if strings.HasPrefix(model, "gemini-") && slices.Contains(imagegen.Models(imagegen.ProtocolTasks), model) {
				row.Mode = "per_request"
				row.BillingModes = []string{"per_request"}
				row.Notice = "按成功出图请求设置本站售价；上游参考价获取失败不影响保存。每次请求生成 1 张，不按 Token 估算费用。"
			}
		case imagegen.ProtocolXuetian:
			row.Mode = "per_request"
			if row.Price == nil && model == "gpt-image-2" {
				row.Price = &modelPrice{Mode: "per_request", UnitPrice: p.Legacy}
			}
		case yihong.Protocol:
			row.Mode = yihongDocumentPrice(model).Mode
		case miaowu.Protocol:
			applyMiaowuPricingSpec(&row, p)
		}
		if row.Price != nil && row.Price.Validate(row.Price.Mode) == nil && (len(row.BillingModes) == 0 || slices.Contains(row.BillingModes, row.Price.Mode)) {
			row.Mode = row.Price.Mode
		}
		if len(row.Resolutions) == 0 && row.Price != nil {
			for resolution := range row.Price.ResolutionPrices {
				row.Resolutions = append(row.Resolutions, resolution)
			}
			slices.Sort(row.Resolutions)
		}
		rows = append(rows, row)
	}
	return attachPricingReferences(p, rows)
}

func retailBillingModes(protocol string) []string {
	switch protocol {
	case "text":
		return []string{"per_token"}
	case imagegen.ProtocolTasks:
		return []string{"per_request", "per_token"}
	case imagegen.ProtocolXuetian:
		return []string{"per_request"}
	case "", seedance.Protocol, videotasks.Protocol:
		// These task protocols can report actual input/output token usage.
		return []string{"per_request", "per_second", "per_token"}
	case yihong.Protocol, miaowu.Protocol, minimaxh3.Protocol:
		return []string{"per_request", "per_second"}
	default:
		return nil
	}
}

func applyMiaowuPricingSpec(row *modelPricingRow, p pricingAccount) {
	if p.SyncedAt == "" {
		price := miaowuDocumentPrice(row.Model)
		row.Mode = price.Mode
		if modes := miaowu.Modes(row.Model); len(price.ResolutionPrices) > 0 && len(modes) > 0 {
			row.Resolutions = slices.Clone(modes[0].Resolutions)
		}
		return
	}
	for _, entry := range p.Catalog {
		if entry.Model != row.Model {
			continue
		}
		row.Mode = entry.PricingMode
		if len(entry.ResolutionPrices) > 0 || (row.Price != nil && len(row.Price.ResolutionPrices) > 0) {
			for _, mode := range entry.Modes {
				for _, resolution := range mode.Resolutions {
					if !slices.Contains(row.Resolutions, resolution) {
						row.Resolutions = append(row.Resolutions, resolution)
					}
				}
			}
		}
		if entry.Error != "" {
			row.Notice += " 上游模型参数暂不兼容：" + entry.Error
		}
		return
	}
	row.Notice += " 上游当前目录未包含此型号，修改售价不会恢复已下架模型。"
}
