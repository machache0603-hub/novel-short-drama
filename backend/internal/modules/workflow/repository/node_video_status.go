package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"backend/internal/database"
	"backend/internal/modules/workflow/domain"
	"github.com/jackc/pgx/v5"
)

type independentNodeRuns struct {
	stamp os.FileInfo
	runs  []domain.RunDTO
	bytes int64
}

func requestedNodeSet(ids []string) (map[string]bool, error) {
	if len(ids) > 256 {
		return nil, domain.ErrInvalidRunScope
	}
	set := map[string]bool{}
	for _, id := range ids {
		if !safeRunID(id) {
			return nil, domain.ErrNodeNotFound
		}
		set[id] = true
	}
	return set, nil
}

func latestIndependentRuns(runs []domain.RunDTO) []domain.RunDTO {
	latest := map[string]domain.RunDTO{}
	all := map[string]domain.RunDTO{}
	for _, run := range runs {
		if run.VideoNodeID == "" {
			continue
		}
		old, exists := latest[run.VideoNodeID]
		currentTime, _ := time.Parse(time.RFC3339Nano, run.StartedAt)
		oldTime, _ := time.Parse(time.RFC3339Nano, old.StartedAt)
		if !exists || currentTime.After(oldTime) || currentTime.Equal(oldTime) && run.ID > old.ID {
			latest[run.VideoNodeID] = run
		}
		if run.Status == "running" {
			all[run.ID] = run
		}
	}
	for _, run := range latest {
		all[run.ID] = run
	}
	result := make([]domain.RunDTO, 0, len(all))
	for _, run := range all {
		result = append(result, run)
	}
	return result
}

// 调用方持有workflow节点锁，返回不可逃逸的轻量缓存对象。
func (r *fsRepository) independentRunsIndex(ctx context.Context, wf string) (*independentNodeRuns, error) {
	dir := filepath.Dir(r.nodeRecordPath(ctx, wf, ".node-runs", "index"))
	stamp, err := os.Stat(dir)
	if errors.Is(err, os.ErrNotExist) {
		return &independentNodeRuns{runs: []domain.RunDTO{}}, nil
	}
	if err != nil {
		return nil, err
	}
	key := r.nodeKey(ctx, wf)
	r.nodeCacheMu.Lock()
	cache := r.independentRunCache[key]
	r.nodeCacheMu.Unlock()
	if cache != nil && sameNodeFile(cache.stamp, stamp) {
		return cache, nil
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	runs := []domain.RunDTO{}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			return nil, err
		}
		var run domain.RunDTO
		if err := json.Unmarshal(data, &run); err != nil {
			return nil, fmt.Errorf("parse independent status: %w", err)
		}
		if light, ok := lightStoredVideoRun(run); ok {
			runs = append(runs, light)
		}
	}
	final, err := os.Stat(dir)
	if err != nil {
		return nil, err
	}
	if !sameNodeFile(stamp, final) {
		return nil, domain.ErrNodeConflict
	}
	cache = &independentNodeRuns{stamp: final, runs: latestIndependentRuns(runs)}
	encoded, _ := json.Marshal(cache.runs)
	cache.bytes = int64(len(encoded))
	r.nodeCacheMu.Lock()
	if r.independentRunCache == nil {
		r.independentRunCache = map[string]*independentNodeRuns{}
	}
	var total int64
	for candidate, value := range r.independentRunCache {
		if candidate != key {
			total += value.bytes
		}
	}
	if len(r.independentRunCache) >= nodeIndexEntries || total+cache.bytes > 16<<20 {
		r.independentRunCache = map[string]*independentNodeRuns{}
	}
	if cache.bytes <= 16<<20 {
		r.independentRunCache[key] = cache
	}
	r.nodeCacheMu.Unlock()
	return cache, nil
}

func (r *fsRepository) LoadNodeVideoStatus(ctx context.Context, wf string, nodeIDs []string) (domain.NodeVideoStatusContext, error) {
	set, err := requestedNodeSet(nodeIDs)
	if err != nil {
		return domain.NodeVideoStatusContext{}, err
	}
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeVideoStatusContext{}, err
	}
	if idx.file.TrashedAt != "" {
		return domain.NodeVideoStatusContext{}, ErrNotFound
	}
	result := domain.NodeVideoStatusContext{WorkflowID: wf, OwnerID: r.ownerID(ctx), PreviewKind: idx.file.Workflow.PreviewKind, Nodes: map[string]domain.NodeDTO{}, Runs: []domain.RunDTO{}, LegacyRuns: []domain.RunDTO{}}
	for id := range set {
		if node, exists := idx.overview[id]; exists {
			copy, err := cloneNodeValue(node)
			if err != nil {
				return result, err
			}
			result.Nodes[id] = copy
		}
	}
	current, err := r.independentRunsIndex(ctx, wf)
	if err != nil {
		return result, err
	}
	for _, run := range current.runs {
		if set[run.VideoNodeID] {
			copy, err := cloneNodeValue(run)
			if err != nil {
				return result, err
			}
			result.Runs = append(result.Runs, copy)
		}
	}
	legacy, err := r.listStoredVideoRuns(ctx, wf, idx)
	if err != nil {
		return result, err
	}
	for _, run := range legacy {
		if set[run.VideoNodeID] {
			result.LegacyRuns = append(result.LegacyRuns, run)
		}
	}
	return result, nil
}

func (r *pgRepository) LoadNodeVideoStatus(ctx context.Context, wf string, nodeIDs []string) (domain.NodeVideoStatusContext, error) {
	set, err := requestedNodeSet(nodeIDs)
	if err != nil {
		return domain.NodeVideoStatusContext{}, err
	}
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeVideoStatusContext{}, err
	}
	if idx.file.TrashedAt != "" {
		return domain.NodeVideoStatusContext{}, ErrNotFound
	}
	result := domain.NodeVideoStatusContext{WorkflowID: wf, OwnerID: r.ownerID(ctx), PreviewKind: idx.file.Workflow.PreviewKind, Nodes: map[string]domain.NodeDTO{}, Runs: []domain.RunDTO{}, LegacyRuns: []domain.RunDTO{}}
	for id := range set {
		if node, exists := idx.overview[id]; exists {
			copy, err := cloneNodeValue(node)
			if err != nil {
				return result, err
			}
			result.Nodes[id] = copy
		}
	}
	var data []byte
	err = database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object('id',value->'id','videoNodeId',value->'videoNodeId','status',value->'status','startedAt',value->'startedAt','finishedAt',value->'finishedAt','states',jsonb_build_object(value->>'videoNodeId',(value->'states'->(value->>'videoNodeId'))-'inputSnapshot'-'videoSnapshot'))) FROM (SELECT value,row_number() OVER(PARTITION BY value->>'videoNodeId' ORDER BY NULLIF(value->>'startedAt','')::timestamptz DESC NULLS LAST,value->>'id' DESC) AS rank FROM jsonb_each(COALESCE(NULLIF(data->'independentRuns','null'::jsonb),'{}'::jsonb)) WHERE value->>'videoNodeId'=ANY($3::text[])) chosen WHERE rank=1 OR value->>'status'='running'),'[]'::jsonb) FROM workflows WHERE user_id=$1 AND wf_id=$2 AND COALESCE(data->>'trashedAt','')=''`, r.ownerID(ctx), wf, nodeIDs).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return result, ErrNotFound
	}
	if err != nil {
		return result, fmt.Errorf("read node video status: %w", err)
	}
	var runs []domain.RunDTO
	if err := json.Unmarshal(data, &runs); err != nil {
		return result, err
	}
	result.Runs = latestIndependentRuns(runs)
	legacy, err := r.ListStoredVideoRuns(ctx, wf)
	if err != nil {
		return result, err
	}
	for _, run := range legacy {
		if set[run.VideoNodeID] {
			result.LegacyRuns = append(result.LegacyRuns, run)
		}
	}
	return result, nil
}
