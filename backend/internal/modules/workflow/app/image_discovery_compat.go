package app

import (
	"context"
	"net/http"

	imageprovider "backend/internal/modules/workflow/providers/image"
)

type discoveredImageModel = imageprovider.DiscoveredModel

func imageDiscoveryBase(base string) (string, error) {
	return imageprovider.DiscoveryBase(base)
}

func discoverImageModels(ctx context.Context, client *http.Client, base, key, protocol string) ([]discoveredImageModel, error) {
	return imageprovider.DiscoverModels(ctx, client, base, key, protocol)
}
