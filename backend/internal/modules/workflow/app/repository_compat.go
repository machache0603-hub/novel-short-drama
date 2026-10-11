package app

import (
	"backend/internal/modules/workflow/repository"
	"github.com/jackc/pgx/v5/pgxpool"
)

type workflowFile = repository.WorkflowFile
type fsRepository = repository.FSRepository
type pgRepository = repository.PGRepository
type templateStore = repository.TemplateStore
type fileTemplateStore = repository.FileTemplateStore
type pgTemplateStore = repository.PGTemplateStore

func newFSRepository(root string, ownerIDs ...int64) (*fsRepository, error) {
	return repository.NewFSRepository(root, ownerIDs...)
}
func newPGRepository(pool *pgxpool.Pool, ownerIDs ...int64) *pgRepository {
	return repository.NewPGRepository(pool, ownerIDs...)
}
func newFileTemplateStore(dataDir string, ownerIDs ...int64) (*fileTemplateStore, error) {
	return repository.NewFileTemplateStore(dataDir, ownerIDs...)
}
func newPGTemplateStore(pool *pgxpool.Pool, ownerIDs ...int64) *pgTemplateStore {
	return repository.NewPGTemplateStore(pool, ownerIDs...)
}
func writeJSONAtomic(path string, v any) error { return repository.WriteJSONAtomic(path, v) }
