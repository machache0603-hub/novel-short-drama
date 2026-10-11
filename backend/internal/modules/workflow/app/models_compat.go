package app

import (
	"backend/internal/modules/workflow/providers/models"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Text-model registry compatibility aliases. The implementation lives in providers/models;
// these aliases keep the workflow composition root and existing API handlers stable while
// the remaining feature packages migrate.
type PlatformAI = models.PlatformAI
type managedPlatform = models.ManagedPlatform
type userModel = models.UserModel
type userModelStore = models.UserModelStore
type fileUserModelStore = models.FileUserModelStore
type pgUserModelStore = models.PGUserModelStore
type modelRegistry = models.Registry
type unavailableModelProvider = models.UnavailableModelProvider

func newFileUserModelStore(dataDir string, ownerIDs ...int64) *fileUserModelStore {
	return models.NewFileUserModelStore(dataDir, ownerIDs...)
}
func newPGUserModelStore(pool *pgxpool.Pool, ownerIDs ...int64) *pgUserModelStore {
	return models.NewPGUserModelStore(pool, ownerIDs...)
}
func newModelRegistry(store userModelStore, platforms []PlatformAI) (*modelRegistry, error) {
	return models.NewRegistry(store, platforms)
}
func maskKey(key string) string               { return models.MaskKey(key) }
func modelOwner(ownerIDs []int64) int64       { return models.ModelOwner(ownerIDs) }
func validateUserModelBase(base string) error { return models.ValidateBase(base) }
func platformProviderFor(platform PlatformAI, model string) AIProvider {
	return models.PlatformProviderFor(platform, model)
}
