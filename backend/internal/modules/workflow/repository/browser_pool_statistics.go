package repository

import (
	"context"
	"time"
)

// Minimal durable success facts. No prompts, Cookie data or per-row reads.
type BrowserPoolSuccess struct {
	ID, RunID, ConnectionID, FinishedAt string
}

func (s *UsageStore) BrowserPoolSuccesses(ctx context.Context, from, until time.Time) ([]BrowserPoolSuccess, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	out := []BrowserPoolSuccess{}
	if s.pool != nil {
		rows, err := s.pool.Query(ctx, `SELECT id, COALESCE(summary->>'runId',''), COALESCE(summary->'browser'->>'connectionId',''), summary->>'finishedAt'
		FROM workflow_usage_records WHERE kind='video' AND status='succeeded' AND summary->>'executionMode'='pool_browser'
		AND NULLIF(summary->>'finishedAt','')::timestamptz >= $1 AND NULLIF(summary->>'finishedAt','')::timestamptz <= $2`, from, until)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var item BrowserPoolSuccess
			if err := rows.Scan(&item.ID, &item.RunID, &item.ConnectionID, &item.FinishedAt); err != nil {
				return nil, err
			}
			out = append(out, item)
		}
		return out, rows.Err()
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, r := range s.index {
		if r.Kind != "video" || r.Status != "succeeded" || r.ExecutionMode != "pool_browser" {
			continue
		}
		end, err := time.Parse(time.RFC3339Nano, r.FinishedAt)
		if err != nil || end.Before(from) || end.After(until) {
			continue
		}
		item := BrowserPoolSuccess{ID: r.ID, RunID: r.RunID, FinishedAt: r.FinishedAt}
		if r.Browser != nil {
			item.ConnectionID = r.Browser.ConnectionID
		}
		out = append(out, item)
	}
	return out, nil
}
