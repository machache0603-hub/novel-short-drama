package app

import (
	"context"
	"net/http"

	imageprovider "backend/internal/modules/workflow/providers/image"
)

type upstreamModelPricing = imageprovider.UpstreamPricing

func discoverImagePricing(ctx context.Context, client *http.Client, base string) (map[string]*upstreamModelPricing, error) {
	return imageprovider.DiscoverPricing(ctx, client, base)
}
