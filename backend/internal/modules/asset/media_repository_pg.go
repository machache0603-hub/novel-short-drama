package asset

import "context"

// 批量核验仅查询元数据，不把媒体 BYTEA 读入内存。
func (r *pgRepository) MediaEntries(ctx context.Context, ids []string) ([]assetEntity, error) {
	rows, err := r.pool.Query(ctx, `SELECT asset_id,kind,mime,size,updated_at,content_revision::text FROM assets WHERE user_id=$1 AND asset_id=ANY($2::text[]) AND NOT is_dir ORDER BY asset_id`, r.ownerID(ctx), ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []assetEntity{}
	for rows.Next() {
		var e assetEntity
		if err := rows.Scan(&e.ID, &e.Kind, &e.Mime, &e.Size, &e.UpdatedAt, &e.ContentVersion); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}
