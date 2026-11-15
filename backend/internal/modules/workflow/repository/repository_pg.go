package repository

import (
	"backend/internal/database"
	"backend/internal/modules/workflow/domain"
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/keylock"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// pgRepository 基于 PostgreSQL 的工作流存储:整份 workflowFile(定义 + 记忆池 + 最近运行)
// 存 workflows.data 的 JSONB 列,与文件实现互换只经 service.go 的 Repository 接口。
type pgRepository struct {
	nodeIndexCache
	writeLocks    keylock.Locks
	pool          *pgxpool.Pool
	legacyOwnerID int64
}

func newPGRepository(pool *pgxpool.Pool, ownerIDs ...int64) *pgRepository {
	ownerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		ownerID = ownerIDs[0]
	}
	return &pgRepository{pool: pool, legacyOwnerID: ownerID}
}

func (r *pgRepository) ownerID(ctx context.Context) int64 {
	if u, ok := ctxutil.CurrentUser(ctx); ok && u.ID > 0 {
		return u.ID
	}
	return r.legacyOwnerID
}

func (r *pgRepository) List(ctx context.Context) ([]workflowFile, error) {
	rows, err := r.pool.Query(ctx, `SELECT data FROM workflows WHERE user_id = $1 AND COALESCE(data->>'trashedAt', '') = '' ORDER BY updated_at DESC`, r.ownerID(ctx))
	if err != nil {
		return nil, fmt.Errorf("list workflows: %w", err)
	}
	defer rows.Close()
	var files []workflowFile
	for rows.Next() {
		var data []byte
		if err := rows.Scan(&data); err != nil {
			return nil, fmt.Errorf("scan workflow: %w", err)
		}
		var f workflowFile
		if err := json.Unmarshal(data, &f); err != nil {
			continue // 单条损坏数据不拖垮列表
		}
		files = append(files, f)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list workflows: %w", err)
	}
	return files, nil
}

func (r *pgRepository) LoadDefinition(ctx context.Context, id string) (workflowFile, error) {
	f, err := r.LoadIncludingTrash(ctx, id)
	if err == nil && f.TrashedAt != "" {
		return workflowFile{}, ErrNotFound
	}
	return f, err
}

func (r *pgRepository) LoadIncludingTrash(ctx context.Context, id string) (workflowFile, error) {
	var data []byte
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT data FROM workflows WHERE user_id = $1 AND wf_id = $2`, r.ownerID(ctx), id).Scan(&data)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return workflowFile{}, ErrNotFound
		}
		return workflowFile{}, fmt.Errorf("load workflow %s: %w", id, err)
	}
	var f workflowFile
	if err := json.Unmarshal(data, &f); err != nil {
		return workflowFile{}, fmt.Errorf("parse workflow %s: %w", id, err)
	}
	f.OwnerID = r.ownerID(ctx)
	idx := buildNodeIndex(f)
	return idx.file, nil
}

func (r *pgRepository) StoreDefinition(ctx context.Context, f workflowFile) error {
	if f.TrashedAt != "" {
		return ErrNotFound
	}
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	release := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, f.Workflow.ID)))
	defer release()
	idx, loadErr := r.nodeIndex(ctx, f.Workflow.ID)
	if loadErr != nil && !errors.Is(loadErr, ErrNotFound) {
		return loadErr
	}
	if loadErr == nil {
		if idx.file.TrashedAt != "" {
			return ErrNotFound
		}
		if err := checkStoredNodeVersions(&f, idx); err != nil {
			return err
		}
	}
	var expectedSequence any
	if loadErr == nil {
		expectedSequence = idx.sequence
		f.NodeDraftSequence = idx.sequence + 1
	}
	f.LastRun, f.Runs = nil, nil
	f.OwnerID = r.ownerID(ctx)
	data, err := json.Marshal(f)
	if err != nil {
		return fmt.Errorf("marshal workflow %s: %w", f.Workflow.ID, err)
	}
	tag, err := database.QuerierFrom(ctx, r.pool).Exec(ctx,
		`INSERT INTO workflows (user_id, wf_id, name, data) VALUES ($1, $2, $3, $4)
			 ON CONFLICT (user_id, wf_id) DO UPDATE SET name = $3, data = $4 || jsonb_build_object('nodeSubmissions', COALESCE(NULLIF(workflows.data->'nodeSubmissions','null'::jsonb),'{}'::jsonb),'independentRuns',COALESCE(NULLIF(workflows.data->'independentRuns','null'::jsonb),'{}'::jsonb),'nodeImageSubmissions',COALESCE(NULLIF(workflows.data->'nodeImageSubmissions','null'::jsonb),'{}'::jsonb)), updated_at = now()
			 WHERE COALESCE(workflows.data->>'trashedAt', '') = '' AND $5::bigint IS NOT NULL AND COALESCE((workflows.data->>'nodeDraftSequence')::bigint,0)=$5`,
		r.ownerID(ctx), f.Workflow.ID, f.Workflow.Name, data, expectedSequence)
	if err != nil {
		return fmt.Errorf("store workflow %s: %w", f.Workflow.ID, err)
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrNodeConflict
	}
	r.nodeCacheMu.Lock()
	if old := r.nodeCache[r.nodeKey(ctx, f.Workflow.ID)]; old != nil {
		r.nodeCacheBytes -= old.accountedBytes
		delete(r.nodeCache, r.nodeKey(ctx, f.Workflow.ID))
	}
	r.nodeCacheMu.Unlock()
	return nil
}

var _ Repository = (*pgRepository)(nil)
