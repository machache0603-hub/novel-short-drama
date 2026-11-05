package asset

import (
	"context"
	"errors"
	"fmt"

	"backend/internal/pkg/ctxutil"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// pgRepository 基于 PostgreSQL 的资产存储:元数据与文件内容(BYTEA)都在 assets 表。
type pgRepository struct {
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

func (r *pgRepository) All(ctx context.Context) ([]assetEntity, error) {
	rows, err := r.pool.Query(ctx,
		`SELECT asset_id, path, is_dir, kind, mime, size, tags, sort_order, updated_at, content_revision::text FROM assets WHERE user_id = $1 ORDER BY path`, r.ownerID(ctx))
	if err != nil {
		return nil, fmt.Errorf("list assets: %w", err)
	}
	defer rows.Close()
	var out []assetEntity
	for rows.Next() {
		var e assetEntity
		if err := rows.Scan(&e.ID, &e.Path, &e.IsDir, &e.Kind, &e.Mime, &e.Size, &e.Tags, &e.Order, &e.UpdatedAt, &e.ContentVersion); err != nil {
			return nil, fmt.Errorf("scan asset: %w", err)
		}
		out = append(out, e)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list assets: %w", err)
	}
	return out, nil
}

func (r *pgRepository) Get(ctx context.Context, id string) (assetEntity, error) {
	var e assetEntity
	err := r.pool.QueryRow(ctx,
		`SELECT asset_id, path, is_dir, kind, mime, size, tags, updated_at, content_revision::text FROM assets WHERE user_id = $1 AND asset_id = $2 AND NOT is_dir`,
		r.ownerID(ctx), id).Scan(&e.ID, &e.Path, &e.IsDir, &e.Kind, &e.Mime, &e.Size, &e.Tags, &e.UpdatedAt, &e.ContentVersion)
	if errors.Is(err, pgx.ErrNoRows) {
		return assetEntity{}, ErrNotFound
	}
	if err != nil {
		return assetEntity{}, fmt.Errorf("get asset: %w", err)
	}
	return e, nil
}

func (r *pgRepository) Content(ctx context.Context, id string) ([]byte, error) {
	var data []byte
	err := r.pool.QueryRow(ctx,
		`SELECT content FROM assets WHERE user_id = $1 AND asset_id = $2 AND NOT is_dir`, r.ownerID(ctx), id).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("read content: %w", err)
	}
	return data, nil
}

func (r *pgRepository) EnsureDir(ctx context.Context, dirPath string) error {
	segs := splitSegs(dirPath)
	for i := 1; i <= len(segs); i++ {
		p := joinSegs(segs[:i])
		if _, err := r.pool.Exec(ctx,
			`INSERT INTO assets (user_id, asset_id, path, is_dir) VALUES ($1, $2, $3, TRUE) ON CONFLICT (user_id, path) DO NOTHING`,
			r.ownerID(ctx), "as_"+randHex(6), p); err != nil {
			return fmt.Errorf("ensure dir %s: %w", p, err)
		}
	}
	return nil
}

func (r *pgRepository) InsertFile(ctx context.Context, e assetEntity, content []byte) error {
	_, err := r.pool.Exec(ctx,
		`INSERT INTO assets (user_id, asset_id, path, is_dir, kind, mime, size, tags, content)
			 VALUES ($1, $2, $3, FALSE, $4, $5, $6, $7, $8)`,
		r.ownerID(ctx), e.ID, e.Path, e.Kind, e.Mime, e.Size, e.Tags, content)
	if err != nil {
		return fmt.Errorf("insert asset %s: %w", e.Path, err)
	}
	return nil
}

func (r *pgRepository) UpdateContent(ctx context.Context, id string, content []byte) error {
	tag, err := r.pool.Exec(ctx,
		`UPDATE assets SET content = $3, size = $4, updated_at = now(), content_revision = content_revision + 1, download_status = '', download_at = NULL WHERE user_id = $1 AND asset_id = $2 AND NOT is_dir`,
		r.ownerID(ctx), id, content, len(content))
	if err != nil {
		return fmt.Errorf("update content: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *pgRepository) CopyFile(ctx context.Context, id, newID, newPath string) error {
	tag, err := r.pool.Exec(ctx,
		`INSERT INTO assets (user_id, asset_id, path, is_dir, kind, mime, size, tags, content)
			 SELECT user_id, $3, $4, is_dir, kind, mime, size, tags, content FROM assets WHERE user_id = $1 AND asset_id = $2 AND NOT is_dir`,
		r.ownerID(ctx), id, newID, newPath)
	if err != nil {
		return fmt.Errorf("copy asset: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *pgRepository) UpdateMeta(ctx context.Context, id, newPath string, tags []string) error {
	tag, err := r.pool.Exec(ctx,
		`UPDATE assets SET path = $3, tags = $4, updated_at = now() WHERE user_id = $1 AND asset_id = $2 AND NOT is_dir`,
		r.ownerID(ctx), id, newPath, tags)
	if err != nil {
		return fmt.Errorf("update asset: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *pgRepository) SetOrders(ctx context.Context, pairs []orderPair) error {
	for _, p := range pairs {
		if _, err := r.pool.Exec(ctx,
			`UPDATE assets SET sort_order = $3 WHERE user_id = $1 AND asset_id = $2 AND NOT is_dir`, r.ownerID(ctx), p.id, p.order); err != nil {
			return fmt.Errorf("set order: %w", err)
		}
	}
	return nil
}

func (r *pgRepository) Delete(ctx context.Context, id string) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM assets WHERE user_id = $1 AND asset_id = $2 AND NOT is_dir`, r.ownerID(ctx), id)
	if err != nil {
		return fmt.Errorf("delete asset: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *pgRepository) RenameDir(ctx context.Context, oldPath, newPath string) error {
	tag, err := r.pool.Exec(ctx,
		`UPDATE assets
		    SET path = $3 || substr(path, char_length($2) + 1), updated_at = now()
		  WHERE user_id = $1
		    AND (path = $2 OR substr(path, 1, char_length($2) + 1) = $2 || '/')`,
		r.ownerID(ctx), oldPath, newPath)
	if err != nil {
		return fmt.Errorf("rename dir: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *pgRepository) DeleteDir(ctx context.Context, dirPath string) error {
	tag, err := r.pool.Exec(ctx,
		`DELETE FROM assets WHERE user_id = $1 AND (path = $2 OR substr(path, 1, char_length($2) + 1) = $2 || '/')`, r.ownerID(ctx), dirPath)
	if err != nil {
		return fmt.Errorf("delete dir: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

var _ Repository = (*pgRepository)(nil)
