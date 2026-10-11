package app

import (
	workflowproviders "backend/internal/modules/workflow/repository/providers"

	"github.com/jackc/pgx/v5/pgxpool"
)

type userVideoModel = workflowproviders.UserVideoModel
type userVideoModelStore = workflowproviders.UserVideoModelStore
type fileUserVideoModelStore = workflowproviders.FileUserVideoModelStore
type pgUserVideoModelStore = workflowproviders.PGUserVideoModelStore

func newFileUserVideoModelStore(dataDir string) *fileUserVideoModelStore {
	return workflowproviders.NewFileUserVideoModelStore(dataDir)
}

func newPGUserVideoModelStore(pool *pgxpool.Pool) *pgUserVideoModelStore {
	return workflowproviders.NewPGUserVideoModelStore(pool)
}
