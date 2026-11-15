package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"backend/internal/database"
	"backend/internal/modules/workflow/domain"
)

type storedNodeRuns struct {
	base os.FileInfo
	dir  os.FileInfo
	runs []domain.RunDTO
}

func lightStoredVideoRun(run domain.RunDTO) (domain.RunDTO, bool) {
	if run.VideoNodeID == "" {
		return domain.RunDTO{}, false
	}
	state, ok := run.States[run.VideoNodeID]
	if !ok {
		return domain.RunDTO{}, false
	}
	state.InputSnapshot, state.VideoSnapshot = nil, nil
	if len([]rune(state.Output)) > 420 {
		state.Output = string([]rune(state.Output)[:420])
		state.OutputTruncated = true
	}
	run.States = map[string]domain.NodeRunDTO{run.VideoNodeID: state}
	run.Logs = nil
	run.Memory = nil
	return run, true
}

// 冷读一次旧归档后只比较元数据；不得在每次进度轮询反复解析180节点的旧运行。
func (r *fsRepository) ListStoredVideoRuns(ctx context.Context, wf string) ([]domain.RunDTO, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return nil, err
	}
	if idx.file.TrashedAt != "" {
		return nil, ErrNotFound
	}
	return r.listStoredVideoRuns(ctx, wf, idx)
}

func (r *fsRepository) listStoredVideoRuns(ctx context.Context, wf string, idx *nodeGraphIndex) ([]domain.RunDTO, error) {
	dir, err := os.Stat(r.runDir(ctx, wf))
	if errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	if err != nil {
		return nil, err
	}
	key := r.nodeKey(ctx, wf)
	r.nodeCacheMu.Lock()
	cache := r.storedNodeRuns[key]
	r.nodeCacheMu.Unlock()
	if cache == nil || !sameNodeFile(cache.base, idx.stamp.base) || !sameNodeFile(cache.dir, dir) {
		cache = &storedNodeRuns{base: idx.stamp.base, dir: dir, runs: []domain.RunDTO{}}
		seen := map[string]bool{}
		add := func(run domain.RunDTO) {
			if seen[run.ID] {
				return
			}
			seen[run.ID] = true
			if light, ok := lightStoredVideoRun(run); ok {
				cache.runs = append(cache.runs, light)
			}
		}
		if idx.file.LastRun != nil {
			add(*idx.file.LastRun)
		}
		for _, run := range idx.file.Runs {
			add(run)
		}
		ids := append([]string(nil), idx.file.RunIDs...)
		if idx.file.LastRunID != "" {
			ids = append(ids, idx.file.LastRunID)
		}
		for _, id := range ids {
			if seen[id] || !safeRunID(id) {
				continue
			}
			data, err := os.ReadFile(filepath.Join(r.runDir(ctx, wf), id+".json"))
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			if err != nil {
				return nil, err
			}
			var run domain.RunDTO
			if err := json.Unmarshal(data, &run); err != nil {
				return nil, fmt.Errorf("parse stored video run: %w", err)
			}
			add(run)
		}
		r.nodeCacheMu.Lock()
		if r.storedNodeRuns == nil {
			r.storedNodeRuns = map[string]*storedNodeRuns{}
		}
		if len(r.storedNodeRuns) >= nodeIndexEntries {
			r.storedNodeRuns = map[string]*storedNodeRuns{}
		}
		r.storedNodeRuns[key] = cache
		r.nodeCacheMu.Unlock()
	}
	return cloneNodeValue(cache.runs)
}

func (r *pgRepository) ListStoredVideoRuns(ctx context.Context, wf string) ([]domain.RunDTO, error) {
	// 数据库只投影原任务状态；不传输旧运行的其他节点或完整输入。
	rows, err := database.QuerierFrom(ctx, r.pool).Query(ctx, `SELECT jsonb_build_object('id',r.data->'id','videoNodeId',r.data->'videoNodeId','status',r.data->'status','startedAt',r.data->'startedAt','finishedAt',r.data->'finishedAt','states',jsonb_build_object(r.data->>'videoNodeId',(r.data->'states'->(r.data->>'videoNodeId'))-'inputSnapshot'-'videoSnapshot')) FROM workflow_runs r JOIN workflows w ON w.id=r.workflow_id WHERE w.user_id=$1 AND w.wf_id=$2 AND COALESCE(w.data->>'trashedAt','')='' AND COALESCE(r.data->>'videoNodeId','')<>'' ORDER BY r.data->>'startedAt' DESC LIMIT $3`, r.ownerID(ctx), wf, maxRunHistory)
	if err != nil {
		return nil, fmt.Errorf("read stored video runs: %w", err)
	}
	defer rows.Close()
	runs := []domain.RunDTO{}
	for rows.Next() {
		var data []byte
		if err := rows.Scan(&data); err != nil {
			return nil, err
		}
		var run domain.RunDTO
		if err := json.Unmarshal(data, &run); err != nil {
			return nil, err
		}
		if light, ok := lightStoredVideoRun(run); ok {
			runs = append(runs, light)
		}
	}
	return runs, rows.Err()
}
