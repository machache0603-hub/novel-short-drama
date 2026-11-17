package app

import (
	"context"
	"maps"
	"net/http"

	"backend/internal/modules/workflow/domain"
	imageprovider "backend/internal/modules/workflow/providers/image"
)

type upstreamModelPricing = imageprovider.UpstreamPricing

// Media snapshots intentionally exclude text-only request settings.
func imagePriceSnapshot(p modelPrice) domain.ImageSubmissionPrice {
	return domain.ImageSubmissionPrice{Plan: p.Plan, Mode: p.Mode, UnitPrice: p.UnitPrice, InputPrice: p.InputPrice, OutputPrice: p.OutputPrice, ResolutionPrices: maps.Clone(p.ResolutionPrices)}
}

func modelPriceFromImageSnapshot(p domain.ImageSubmissionPrice) modelPrice {
	return modelPrice{Plan: p.Plan, Mode: p.Mode, UnitPrice: p.UnitPrice, InputPrice: p.InputPrice, OutputPrice: p.OutputPrice, ResolutionPrices: maps.Clone(p.ResolutionPrices)}
}

func discoverImagePricing(ctx context.Context, client *http.Client, base string) (map[string]*upstreamModelPricing, error) {
	return imageprovider.DiscoverPricing(ctx, client, base)
}
