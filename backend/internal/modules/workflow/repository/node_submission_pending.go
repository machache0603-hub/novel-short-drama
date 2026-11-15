package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"backend/internal/database"
	"backend/internal/modules/workflow/domain"
	"github.com/jackc/pgx/v5"
)

type pendingNodeIndex struct {
	stamp   os.FileInfo
	records map[string]domain.NodeSubmissionRecord
	bytes   int64
}

func (r *fsRepository) PendingNodeSubmission(ctx context.Context, wf, nodeID string) (domain.NodeSubmissionRecord, error) {
	return r.pendingSubmission(ctx, wf, nodeID, ".node-submissions", r.nodeKey(ctx, wf), "submission:")
}

// 视频与图片各用独立目录和缓存键；同一扫描逻辑不重新解释另一类记录。
func (r *fsRepository) pendingSubmission(ctx context.Context, wf, nodeID, namespace, key, lockPrefix string) (domain.NodeSubmissionRecord, error) {
	if err := r.nodeAccess(ctx, wf); err != nil {
		return domain.NodeSubmissionRecord{}, err
	}
	unlock := r.nodeLocks.Lock(nodeLockKey(lockPrefix + r.nodeKey(ctx, wf)))
	defer unlock()
	dir := filepath.Dir(r.nodeRecordPath(ctx, wf, namespace, "index"))
	stamp, err := os.Stat(dir)
	if errors.Is(err, os.ErrNotExist) {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionNotFound
	}
	if err != nil {
		return domain.NodeSubmissionRecord{}, fmt.Errorf("stat pending node submissions: %w", err)
	}
	r.nodeCacheMu.Lock()
	cache := r.pendingNodeCache[key]
	r.nodeCacheMu.Unlock()
	if cache == nil || !sameNodeFile(cache.stamp, stamp) {
		cache = &pendingNodeIndex{stamp: stamp, records: map[string]domain.NodeSubmissionRecord{}}
		entries, err := os.ReadDir(dir)
		if err != nil {
			return domain.NodeSubmissionRecord{}, err
		}
		for _, entry := range entries {
			if err := ctx.Err(); err != nil {
				return domain.NodeSubmissionRecord{}, err
			}
			if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") || strings.HasPrefix(entry.Name(), ".") {
				continue
			}
			data, err := os.ReadFile(filepath.Join(dir, entry.Name()))
			if err != nil {
				return domain.NodeSubmissionRecord{}, err
			}
			// 已完成记录只读轻量头，不把历史快照驻留内存。
			var head struct {
				Phase string `json:"phase"`
			}
			if err := json.Unmarshal(data, &head); err != nil {
				return domain.NodeSubmissionRecord{}, err
			}
			if head.Phase != "pending" && head.Phase != "unknown" {
				continue
			}
			var record domain.NodeSubmissionRecord
			if err := json.Unmarshal(data, &record); err != nil {
				return record, err
			}
			old, exists := cache.records[record.NodeID]
			if !exists || record.CreatedAt > old.CreatedAt {
				cache.records[record.NodeID] = record
			}
			cache.bytes += int64(len(data))
		}
		final, err := os.Stat(dir)
		if err != nil {
			return domain.NodeSubmissionRecord{}, err
		}
		if !sameNodeFile(stamp, final) {
			return domain.NodeSubmissionRecord{}, domain.ErrNodeConflict
		}
		r.nodeCacheMu.Lock()
		if r.pendingNodeCache == nil {
			r.pendingNodeCache = map[string]*pendingNodeIndex{}
		}
		var total int64
		for candidate, value := range r.pendingNodeCache {
			if candidate != key {
				total += value.bytes
			}
		}
		if len(r.pendingNodeCache) >= nodeIndexEntries || total+cache.bytes > 16<<20 {
			r.pendingNodeCache = map[string]*pendingNodeIndex{}
		}
		// 超预算仅不缓存，不遗漏或删除任何未知原任务。
		if cache.bytes <= 16<<20 {
			r.pendingNodeCache[key] = cache
		}
		r.nodeCacheMu.Unlock()
	}
	record, ok := cache.records[nodeID]
	if !ok {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionNotFound
	}
	return cloneNodeValue(record)
}

func (r *pgRepository) PendingNodeSubmission(ctx context.Context, wf, nodeID string) (domain.NodeSubmissionRecord, error) {
	var data []byte
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT (SELECT value FROM jsonb_each(COALESCE(NULLIF(data->'nodeSubmissions','null'::jsonb),'{}'::jsonb)) WHERE value->>'nodeId'=$3 AND value->>'phase' IN ('pending','unknown') ORDER BY value->>'createdAt' DESC LIMIT 1) FROM workflows WHERE user_id=$1 AND wf_id=$2 AND COALESCE(data->>'trashedAt','')=''`, r.ownerID(ctx), wf, nodeID).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.NodeSubmissionRecord{}, ErrNotFound
	}
	if err != nil {
		return domain.NodeSubmissionRecord{}, fmt.Errorf("read pending node submission: %w", err)
	}
	if len(data) == 0 || string(data) == "null" {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionNotFound
	}
	var record domain.NodeSubmissionRecord
	if err := json.Unmarshal(data, &record); err != nil {
		return record, fmt.Errorf("parse pending node submission: %w", err)
	}
	return record, nil
}
