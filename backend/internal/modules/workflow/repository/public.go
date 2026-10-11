package repository

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

type FSRepository = fsRepository
type PGRepository = pgRepository

type TemplateStore = templateStore
type FileTemplateStore = fileTemplateStore
type PGTemplateStore = pgTemplateStore

func NewFSRepository(root string, ownerIDs ...int64) (*FSRepository, error) {
	return newFSRepository(root, ownerIDs...)
}
func NewPGRepository(pool *pgxpool.Pool, ownerIDs ...int64) *PGRepository {
	return newPGRepository(pool, ownerIDs...)
}
func NewFileTemplateStore(dataDir string, ownerIDs ...int64) (*FileTemplateStore, error) {
	return newFileTemplateStore(dataDir, ownerIDs...)
}
func NewPGTemplateStore(pool *pgxpool.Pool, ownerIDs ...int64) *PGTemplateStore {
	return newPGTemplateStore(pool, ownerIDs...)
}
func (r *fsRepository) Root() string                                 { return r.root }
func (r *fsRepository) OwnerID(ctx context.Context) int64            { return r.ownerID(ctx) }
func (r *fsRepository) Path(ctx context.Context, id string) string   { return r.path(ctx, id) }
func (r *fsRepository) RunDir(ctx context.Context, id string) string { return r.runDir(ctx, id) }
func WriteJSONAtomic(path string, v any) error                       { return writeJSONAtomic(path, v) }

func (s *pgTemplateStore) Insert(ownerID int64, t TemplateDTO) error { return s.insert(ownerID, t) }
