package repository

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"backend/internal/pkg/ctxutil"
)

// fsRepository 基于本地文件系统的 JSON 存储实现;
// 换 PostgreSQL 时只需给 service.go 里的 Repository 接口换实现。
type fsRepository struct {
	root          string
	legacyOwnerID int64
}

func newFSRepository(root string, ownerIDs ...int64) (*fsRepository, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, fmt.Errorf("resolve workflow data dir %s: %w", root, err)
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return nil, fmt.Errorf("create workflow data dir %s: %w", abs, err)
	}
	ownerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		ownerID = ownerIDs[0]
	}
	return &fsRepository{root: abs, legacyOwnerID: ownerID}, nil
}

func (r *fsRepository) ownerID(ctx context.Context) int64 {
	if u, ok := ctxutil.CurrentUser(ctx); ok && u.ID > 0 {
		return u.ID
	}
	return r.legacyOwnerID
}

func (r *fsRepository) ownerRoot(ctx context.Context) string {
	if r.ownerID(ctx) == r.legacyOwnerID {
		return r.root
	}
	return filepath.Join(r.root, ".users", fmt.Sprintf("%d", r.ownerID(ctx)))
}

func (r *fsRepository) path(ctx context.Context, id string) string {
	return filepath.Join(r.ownerRoot(ctx), id+".json")
}

func (r *fsRepository) List(ctx context.Context) ([]workflowFile, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	root := r.ownerRoot(ctx)
	if err := os.MkdirAll(root, 0o700); err != nil {
		return nil, fmt.Errorf("create owner workflow dir: %w", err)
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, fmt.Errorf("read workflow dir: %w", err)
	}
	var files []workflowFile
	for _, e := range entries {
		// 只认 wf_*.json,跳过目录内的其他配置文件(如 models.json)
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") || !strings.HasPrefix(e.Name(), "wf_") {
			continue
		}
		f, err := r.Load(ctx, strings.TrimSuffix(e.Name(), ".json"))
		if err != nil {
			continue // 单个损坏文件不拖垮列表
		}
		files = append(files, f)
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Workflow.UpdatedAt > files[j].Workflow.UpdatedAt })
	return files, nil
}

func (r *fsRepository) Load(ctx context.Context, id string) (workflowFile, error) {
	f, err := r.loadForOwner(ctx, id)
	if err != nil || !safeRunID(id) {
		return f, err
	}
	if len(f.RunIDs) > 0 {
		for _, runID := range f.RunIDs {
			run, err := r.LoadRun(ctx, id, runID)
			if err != nil {
				return f, err
			}
			f.Runs = append(f.Runs, run)
			if runID == f.LastRunID {
				copy := run
				f.LastRun = &copy
			}
		}
		return f, nil
	}
	entries, err := os.ReadDir(r.runDir(ctx, id))
	if os.IsNotExist(err) {
		return f, nil
	}
	if err != nil {
		return f, fmt.Errorf("read workflow history: %w", err)
	}
	seen := map[string]bool{}
	for _, run := range f.Runs {
		seen[run.ID] = true
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		runID := strings.TrimSuffix(e.Name(), ".json")
		if seen[runID] {
			continue
		}
		run, err := r.LoadRun(ctx, id, runID)
		if err != nil {
			return f, err
		}
		f.Runs = append(f.Runs, run)
		if runID == f.LastRunID {
			copy := run
			f.LastRun = &copy
		}
	}
	sort.Slice(f.Runs, func(i, j int) bool {
		if f.Runs[i].StartedAt == f.Runs[j].StartedAt {
			return f.Runs[i].ID > f.Runs[j].ID
		}
		return f.Runs[i].StartedAt > f.Runs[j].StartedAt
	})
	// 最近运行优先，避免同一秒完成的运行按随机 ID 排序后漏出历史窗口。
	for i, run := range f.Runs {
		if run.ID == f.LastRunID {
			f.Runs = append([]RunDTO{run}, append(f.Runs[:i:i], f.Runs[i+1:]...)...)
			break
		}
	}
	if len(f.Runs) > maxRunHistory {
		f.Runs = f.Runs[:maxRunHistory]
	}
	return f, nil
}

func (r *fsRepository) loadForOwner(ctx context.Context, id string) (workflowFile, error) {
	if !safeRunID(id) {
		return workflowFile{}, ErrNotFound
	}
	data, err := os.ReadFile(r.path(ctx, id))
	if err != nil {
		if os.IsNotExist(err) {
			return workflowFile{}, ErrNotFound
		}
		return workflowFile{}, fmt.Errorf("read workflow %s: %w", id, err)
	}
	var f workflowFile
	if err := json.Unmarshal(data, &f); err != nil {
		return workflowFile{}, fmt.Errorf("parse workflow %s: %w", id, err)
	}
	if f.OwnerID == 0 {
		f.OwnerID = r.legacyOwnerID
	}
	if f.OwnerID != r.ownerID(ctx) {
		return workflowFile{}, ErrNotFound
	}
	return f, nil
}

func (r *fsRepository) Store(ctx context.Context, f workflowFile) error {
	return r.StoreDefinition(ctx, f)
}

func (r *fsRepository) Delete(ctx context.Context, id string) error {
	if !safeRunID(id) {
		return ErrNotFound
	}
	if _, err := r.loadForOwner(ctx, id); err != nil {
		return err
	}
	if err := os.Remove(r.path(ctx, id)); err != nil {
		if os.IsNotExist(err) {
			return ErrNotFound
		}
		return fmt.Errorf("delete workflow %s: %w", id, err)
	}
	if err := os.RemoveAll(r.runDir(ctx, id)); err != nil {
		return fmt.Errorf("delete workflow archive %s: %w", id, err)
	}
	return nil
}
