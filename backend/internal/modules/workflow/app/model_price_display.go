package app

import (
	"backend/internal/modules/workflow/domain"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"math/big"
)

// A fallback provider can charge a different rate. Publish a range only when
// every eligible provider has an explicit price with the same billing unit.
// This path reads local configuration only; listing models never calls upstream.
func modelDisplayPrice(prices []*modelPrice) *domain.ModelPriceDTO {
	if len(prices) == 0 || prices[0] == nil {
		return nil
	}
	mode := prices[0].Mode
	if mode != "per_request" && mode != "per_second" && mode != "per_token" {
		return nil
	}
	result := &domain.ModelPriceDTO{Mode: mode}
	if mode == "per_token" {
		result.Input, result.Output = &domain.ModelRequestPriceDTO{}, &domain.ModelRequestPriceDTO{}
	}
	for _, price := range prices {
		if price == nil || price.Validate(mode) != nil {
			return nil
		}
		if mode == "per_token" {
			includeModelPrice(result.Input, price.InputPrice)
			includeModelPrice(result.Output, price.OutputPrice)
		} else {
			if len(price.ResolutionPrices) > 0 {
				for _, value := range price.ResolutionPrices {
					includeModelPrice(&result.ModelRequestPriceDTO, value)
				}
			} else {
				includeModelPrice(&result.ModelRequestPriceDTO, price.UnitPrice)
			}
		}
	}
	return result
}

// Only called with validated decimal prices; compare exactly without rounding.
func includeModelPrice(span *domain.ModelRequestPriceDTO, price string) {
	value, _ := new(big.Rat).SetString(price)
	min, _ := new(big.Rat).SetString(span.Min)
	max, _ := new(big.Rat).SetString(span.Max)
	if min == nil || value.Cmp(min) < 0 {
		span.Min = price
	}
	if max == nil || value.Cmp(max) > 0 {
		span.Max = price
	}
}

// Keep old clients from labelling per-second or token rates as per-request.
func requestPriceOnly(price *domain.ModelPriceDTO) *domain.ModelRequestPriceDTO {
	if price == nil || price.Mode != "per_request" {
		return nil
	}
	return &price.ModelRequestPriceDTO
}

func imageDisplayPrice(provider managedImageProvider, model string) *modelPrice {
	if price := priceForModel(provider.Prices, model); price != nil {
		return price
	}
	// The synchronous Xuetian driver bills this legacy per-image site price.
	if imagegen.Protocol(provider.Protocol) == imagegen.ProtocolXuetian && model == "gpt-image-2" {
		return &modelPrice{Mode: "per_request", UnitPrice: provider.UnitPrice}
	}
	return nil
}
