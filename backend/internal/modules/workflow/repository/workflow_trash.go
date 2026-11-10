package repository

import (
	"context"
	"os"
	"sort"
	"strings"

	"backend/internal/database"
	"backend/internal/modules/workflow/domain"
)

func (r *fsRepository) LoadIncludingTrash(ctx context.Context, id string) (WorkflowFile, error) {
	return r.loadForOwner(ctx, id)
}

func (r *fsRepository) SetTrashed(ctx context.Context, id, at string) error {
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	f, err := r.loadForOwner(ctx, id)
	if err != nil {
		return err
	}
	if (f.TrashedAt == "") == (at == "") {
		return nil
	}
	f.TrashedAt = at
	return writeJSONAtomic(r.path(ctx, id), f)
}

func (r *fsRepository) TrashedSummaries(ctx context.Context) ([]domain.TrashedWorkflow, error) {
	items := []domain.TrashedWorkflow{}
	entries, err := os.ReadDir(r.ownerRoot(ctx))
	if os.IsNotExist(err) {
		return items, nil
	}
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if entry.IsDir() || !strings.HasPrefix(entry.Name(), "wf_") || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		f, err := r.loadForOwner(ctx, strings.TrimSuffix(entry.Name(), ".json"))
		if err != nil || f.TrashedAt == "" {
			continue
		}
		items = append(items, domain.TrashedWorkflow{WorkflowListItem: WorkflowListItem{ID: f.Workflow.ID, Name: f.Workflow.Name, NodeCount: len(f.Workflow.Nodes), UpdatedAt: f.Workflow.UpdatedAt}, TrashedAt: f.TrashedAt})
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].TrashedAt == items[j].TrashedAt {
			return items[i].ID > items[j].ID
		}
		return items[i].TrashedAt > items[j].TrashedAt
	})
	return items, nil
}

func (r *pgRepository) SetTrashed(ctx context.Context, id, at string) error {
	// Only touch the marker, preserving archives and unrelated fields, including
	// fields introduced by later versions. All service transitions hold the workflow lock.
	tag, err := database.QuerierFrom(ctx, r.pool).Exec(ctx, `UPDATE workflows SET data = CASE
		WHEN $3 = '' THEN data - 'trashedAt'
		WHEN COALESCE(data->>'trashedAt', '') = '' THEN jsonb_set(data, '{trashedAt}', to_jsonb($3::text))
		ELSE data END WHERE user_id = $1 AND wf_id = $2`, r.ownerID(ctx), id, at)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *pgRepository) TrashedSummaries(ctx context.Context) ([]domain.TrashedWorkflow, error) {
	rows, err := database.QuerierFrom(ctx, r.pool).Query(ctx, `SELECT wf_id, name,
		jsonb_array_length(COALESCE(NULLIF(data->'workflow'->'nodes', 'null'::jsonb), '[]'::jsonb)),
		data->'workflow'->>'updatedAt', data->>'trashedAt' FROM workflows
		WHERE user_id = $1 AND COALESCE(data->>'trashedAt', '') <> '' ORDER BY data->>'trashedAt' DESC, id DESC`, r.ownerID(ctx))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []domain.TrashedWorkflow{}
	for rows.Next() {
		var item domain.TrashedWorkflow
		if err := rows.Scan(&item.ID, &item.Name, &item.NodeCount, &item.UpdatedAt, &item.TrashedAt); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

var _ TrashRepository = (*fsRepository)(nil)
var _ TrashRepository = (*pgRepository)(nil)
