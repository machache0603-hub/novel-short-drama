package repository

import (
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type BatchWorkflow struct {
	OwnerID    int64
	WorkflowID string
}

// 仅枚举工作流定义，不扫描浏览器凭据或运行文件。
func (r *fsRepository) BatchWorkflows(ctx context.Context) ([]BatchWorkflow, error) {
	owners := []int64{r.legacyOwnerID}
	entries, err := os.ReadDir(filepath.Join(r.root, ".users"))
	if err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	for _, e := range entries {
		if id, err := strconv.ParseInt(e.Name(), 10, 64); e.IsDir() && err == nil && id > 0 && id != r.legacyOwnerID {
			owners = append(owners, id)
		}
	}
	out := []BatchWorkflow{}
	var failures []error
	for _, owner := range owners {
		c := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: owner})
		paths, err := filepath.Glob(filepath.Join(r.ownerRoot(c), "wf_*.json"))
		if err != nil {
			return nil, err
		}
		for _, p := range paths {
			data, err := os.ReadFile(p)
			if err != nil {
				failures = append(failures, err)
				continue
			}
			var f workflowFile
			if err := json.Unmarshal(data, &f); err != nil {
				failures = append(failures, err)
				continue
			}
			if f.VideoBatch != nil && batchNeedsWatch(f.VideoBatch) {
				out = append(out, BatchWorkflow{owner, strings.TrimSuffix(filepath.Base(p), ".json")})
			}
		}
	}
	return out, errors.Join(failures...)
}

func batchNeedsWatch(r *VideoBatchRecord) bool {
	if r.Batch.Status == "running" {
		return true
	}
	if r.Batch.Mode == "doubao_prepare_all" && r.Batch.Status == "cancelled" {
		for _, item := range r.Batch.Items {
			if item.Status != "done" && item.Status != "failed" && item.Status != "cancelled" {
				return true
			}
		}
	}
	for _, item := range r.Batch.Items {
		if item.Status == "running" || item.Status == "dispatching" || item.Status == "submitting" || r.Batch.Mode == "doubao_prepare_all" && item.Status == "review" {
			return true
		}
	}
	return false
}

func (r *pgRepository) BatchWorkflows(ctx context.Context) ([]BatchWorkflow, error) {
	rows, err := r.pool.Query(ctx, `SELECT user_id, wf_id, data->'videoBatch' FROM workflows WHERE data->'videoBatch' IS NOT NULL`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BatchWorkflow{}
	for rows.Next() {
		var ref BatchWorkflow
		var data []byte
		if err := rows.Scan(&ref.OwnerID, &ref.WorkflowID, &data); err != nil {
			return nil, err
		}
		var record VideoBatchRecord
		if err := json.Unmarshal(data, &record); err != nil {
			return nil, err
		}
		if batchNeedsWatch(&record) {
			out = append(out, ref)
		}
	}
	return out, rows.Err()
}
