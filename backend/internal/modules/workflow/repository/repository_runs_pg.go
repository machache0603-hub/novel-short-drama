package repository

import (
	"backend/internal/database"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/jackc/pgx/v5"
)

func (r *pgRepository) Summaries(ctx context.Context) ([]WorkflowListItem, error) {
	rows, err := database.QuerierFrom(ctx, r.pool).Query(ctx, `SELECT wf_id, name, jsonb_array_length(COALESCE(NULLIF(data->'workflow'->'nodes', 'null'::jsonb), '[]'::jsonb)), data->'workflow'->>'updatedAt' FROM workflows WHERE user_id = $1 AND COALESCE(data->>'trashedAt', '') = '' ORDER BY updated_at DESC, id DESC`, r.ownerID(ctx))
	if err != nil {
		return nil, fmt.Errorf("list workflow summaries: %w", err)
	}
	defer rows.Close()
	items := []WorkflowListItem{}
	for rows.Next() {
		var item WorkflowListItem
		if err := rows.Scan(&item.ID, &item.Name, &item.NodeCount, &item.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan workflow summary: %w", err)
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (r *pgRepository) RunSummaries(ctx context.Context, id string) ([]RunSummaryDTO, error) {
	rows, err := database.QuerierFrom(ctx, r.pool).Query(ctx, `SELECT r.run_id, r.data->>'status', r.data->>'startedAt', (SELECT count(*) FROM jsonb_object_keys(COALESCE(NULLIF(r.data->'states', 'null'::jsonb), '{}'::jsonb))) FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id WHERE w.user_id = $1 AND w.wf_id = $2 AND COALESCE(w.data->>'trashedAt', '') = '' ORDER BY (r.run_id = w.data->>'lastRunId') DESC, r.data->>'startedAt' DESC, r.id DESC LIMIT $3`, r.ownerID(ctx), id, maxRunHistory)
	if err != nil {
		return nil, fmt.Errorf("list run summaries: %w", err)
	}
	defer rows.Close()
	items := []RunSummaryDTO{}
	for rows.Next() {
		var item RunSummaryDTO
		if err := rows.Scan(&item.ID, &item.Status, &item.StartedAt, &item.NodeCount); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (r *pgRepository) LoadRun(ctx context.Context, id, runID string) (RunDTO, error) {
	var data []byte
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT r.data FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id WHERE w.user_id = $1 AND w.wf_id = $2 AND COALESCE(w.data->>'trashedAt', '') = '' AND r.run_id = $3`, r.ownerID(ctx), id, runID).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return RunDTO{}, ErrRunNotFound
	}
	if err != nil {
		return RunDTO{}, fmt.Errorf("load workflow run: %w", err)
	}
	var dto RunDTO
	if err := json.Unmarshal(data, &dto); err != nil {
		return dto, fmt.Errorf("parse workflow run: %w", err)
	}
	return dto, nil
}

func (r *pgRepository) Load(ctx context.Context, id string) (workflowFile, error) {
	f, err := r.LoadDefinition(ctx, id)
	if err != nil {
		return f, err
	}
	rows, err := database.QuerierFrom(ctx, r.pool).Query(ctx, `SELECT r.data FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id WHERE w.user_id = $1 AND w.wf_id = $2 AND COALESCE(w.data->>'trashedAt', '') = '' ORDER BY r.data->>'startedAt' DESC, r.id DESC LIMIT $3`, r.ownerID(ctx), id, maxRunHistory)
	if err != nil {
		return f, fmt.Errorf("load workflow history: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var data []byte
		if err := rows.Scan(&data); err != nil {
			return f, err
		}
		var run RunDTO
		if err := json.Unmarshal(data, &run); err != nil {
			return f, err
		}
		f.Runs = append(f.Runs, run)
		if run.ID == f.LastRunID {
			copy := run
			f.LastRun = &copy
		}
	}
	return f, rows.Err()
}

func (r *pgRepository) Store(ctx context.Context, f workflowFile) error {
	// 定义指针与历史正文在同一事务内提交；事务由 service 注入的 ctx 管理。
	runs := f.Runs
	if f.LastRun != nil {
		f.LastRunID = f.LastRun.ID
		runs = append(append([]RunDTO{}, runs...), *f.LastRun)
	}
	if err := r.StoreDefinition(ctx, f); err != nil {
		return err
	}
	q := database.QuerierFrom(ctx, r.pool)
	data, err := json.Marshal(runs)
	if err != nil {
		return fmt.Errorf("marshal run archive: %w", err)
	}
	if len(runs) > 0 {
		_, err = q.Exec(ctx, `INSERT INTO workflow_runs (workflow_id, run_id, data) SELECT w.id, entry->>'id', entry FROM workflows w CROSS JOIN LATERAL jsonb_array_elements($3::jsonb) entry WHERE w.user_id = $1 AND w.wf_id = $2 AND COALESCE(w.data->>'trashedAt', '') = '' ON CONFLICT (workflow_id, run_id) DO NOTHING`, r.ownerID(ctx), f.Workflow.ID, data)
		if err != nil {
			return fmt.Errorf("store run archive: %w", err)
		}
	}
	_, err = q.Exec(ctx, `DELETE FROM workflow_runs WHERE workflow_id = (SELECT id FROM workflows WHERE user_id = $1 AND wf_id = $2 AND COALESCE(data->>'trashedAt', '') = '') AND id NOT IN (SELECT r.id FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id WHERE w.user_id = $1 AND w.wf_id = $2 AND COALESCE(w.data->>'trashedAt', '') = '' ORDER BY (r.run_id = w.data->>'lastRunId') DESC, r.data->>'startedAt' DESC, r.id DESC LIMIT $3)`, r.ownerID(ctx), f.Workflow.ID, maxRunHistory)
	return err
}
