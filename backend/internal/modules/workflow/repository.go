package workflow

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

// workflowFile 单个工作流的持久化形态(定义 + 记忆池 + 最近运行快照 + 历史)。
type workflowFile struct {
	OwnerID  int64         `json:"ownerId"`
	Workflow WorkflowDTO   `json:"workflow"`
	Memory   []MemoryEntry `json:"memory"`
	LastRun  *RunDTO       `json:"lastRun,omitempty"`
	Runs     []RunDTO      `json:"runs,omitempty"` // 运行历史,新的在前,最多保留 maxRunHistory 条
}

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
	return r.loadForOwner(ctx, id)
}

func (r *fsRepository) loadForOwner(ctx context.Context, id string) (workflowFile, error) {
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
	f.OwnerID = r.ownerID(ctx)
	if err := os.MkdirAll(r.ownerRoot(ctx), 0o700); err != nil {
		return fmt.Errorf("create owner workflow dir: %w", err)
	}
	data, err := json.MarshalIndent(f, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal workflow %s: %w", f.Workflow.ID, err)
	}
	if err := os.WriteFile(r.path(ctx, f.Workflow.ID), data, 0o600); err != nil {
		return fmt.Errorf("write workflow %s: %w", f.Workflow.ID, err)
	}
	return nil
}

func (r *fsRepository) Delete(ctx context.Context, id string) error {
	if _, err := r.loadForOwner(ctx, id); err != nil {
		return err
	}
	if err := os.Remove(r.path(ctx, id)); err != nil {
		if os.IsNotExist(err) {
			return ErrNotFound
		}
		return fmt.Errorf("delete workflow %s: %w", id, err)
	}
	return nil
}
