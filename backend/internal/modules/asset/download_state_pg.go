package asset

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"time"
)

func (r *pgRepository) DownloadStates(ctx context.Context) ([]DownloadStateDTO, error) {
	rows, err := r.pool.Query(ctx, `SELECT asset_id,content_revision::text,download_status,download_at FROM assets WHERE user_id=$1 AND NOT is_dir AND download_status<>''`, r.ownerID(ctx))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DownloadStateDTO{}
	for rows.Next() {
		var d DownloadStateDTO
		var at time.Time
		if err := rows.Scan(&d.AssetID, &d.Version, &d.Status, &at); err != nil {
			return nil, err
		}
		d.At = at.UTC().Format(time.RFC3339Nano)
		out = append(out, d)
	}
	return out, rows.Err()
}
func (r *pgRepository) MarkDownloaded(ctx context.Context, id string, req DownloadMarkReq) (DownloadStateDTO, error) {
	var d DownloadStateDTO
	var at time.Time
	err := r.pool.QueryRow(ctx, `UPDATE assets SET download_status=CASE WHEN download_status='saved' THEN 'saved' ELSE $4 END,
 download_at=CASE WHEN download_status='saved' THEN download_at ELSE now() END
 WHERE user_id=$1 AND asset_id=$2 AND NOT is_dir AND content_revision::text=$3
 RETURNING asset_id,content_revision::text,download_status,download_at`, r.ownerID(ctx), id, req.Version, req.Status).Scan(&d.AssetID, &d.Version, &d.Status, &at)
	if errors.Is(err, pgx.ErrNoRows) {
		return DownloadStateDTO{}, errDownloadState
	}
	if err != nil {
		return DownloadStateDTO{}, err
	}
	d.At = at.UTC().Format(time.RFC3339Nano)
	return d, nil
}
