package app

import (
	providerstore "backend/internal/modules/workflow/repository/providers"
)

type managedImageProvider = providerstore.ManagedImageProvider
type imageProviderStore = providerstore.ImageProviderStore
type managedVideoProvider = providerstore.ManagedVideoProvider
type videoProviderStore = providerstore.VideoProviderStore
type managedTextProvider = providerstore.ManagedTextProvider
type textProviderStore = providerstore.TextProviderStore
