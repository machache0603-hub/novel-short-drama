package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// 同目录临时文件 + rename，防止异常退出留下半份 JSON。
func writeJSONAtomic(path string, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".writing-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err := f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func (r *fsRepository) runDir(ctx context.Context, id string) string {
	return filepath.Join(r.ownerRoot(ctx), ".runs", id)
}
func safeRunID(id string) bool {
	return id != "" && id != "." && id != ".." && !strings.ContainsAny(id, "/\\")
}

func (r *fsRepository) LoadDefinition(ctx context.Context, id string) (workflowFile, error) {
	f, err := r.loadForOwner(ctx, id)
	if err == nil && f.TrashedAt != "" {
		return workflowFile{}, ErrNotFound
	}
	return f, err
}

func (r *fsRepository) StoreDefinition(ctx context.Context, f workflowFile) error {
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	if !safeRunID(f.Workflow.ID) || f.TrashedAt != "" {
		return ErrNotFound
	}
	if existing, err := r.loadForOwner(ctx, f.Workflow.ID); err != nil && !errors.Is(err, ErrNotFound) {
		return err
	} else if existing.TrashedAt != "" {
		return ErrNotFound
	}
	if err := r.checkDefinitionVersions(ctx, &f); err != nil {
		return err
	}
	// 兼容旧文件：先持久化全部历史，再原子替换定义；中断可安全重试。
	runs := f.Runs
	if f.LastRun != nil {
		f.LastRunID = f.LastRun.ID
		runs = append([]RunDTO{*f.LastRun}, runs...)
	}
	if len(runs) > 0 {
		f.RunIDs = nil
		f.RunSummaries = nil
	}
	seen := map[string]bool{}
	for _, run := range runs {
		if seen[run.ID] || len(f.RunIDs) >= maxRunHistory {
			continue
		}
		seen[run.ID] = true
		f.RunIDs = append(f.RunIDs, run.ID)
		f.RunSummaries = append(f.RunSummaries, RunSummaryDTO{ID: run.ID, Status: run.Status, StartedAt: run.StartedAt, NodeCount: len(run.States)})
		if !safeRunID(run.ID) {
			return ErrRunNotFound
		}
		if err := writeJSONAtomic(filepath.Join(r.runDir(ctx, f.Workflow.ID), run.ID+".json"), run); err != nil {
			return fmt.Errorf("store workflow run: %w", err)
		}
	}
	f.OwnerID, f.LastRun, f.Runs = r.ownerID(ctx), nil, nil
	if err := writeJSONAtomic(r.path(ctx, f.Workflow.ID), f); err != nil {
		return fmt.Errorf("store workflow definition: %w", err)
	}
	r.pruneNodeDrafts(ctx, f.Workflow.ID, f.NodeDraftSequence)
	// 定义切换成功后才执行既有的十条保留策略，失败时不清理旧正文。
	if len(runs) > 0 {
		entries, err := os.ReadDir(r.runDir(ctx, f.Workflow.ID))
		if err != nil {
			return err
		}
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") && !seen[strings.TrimSuffix(e.Name(), ".json")] {
				if err := os.Remove(filepath.Join(r.runDir(ctx, f.Workflow.ID), e.Name())); err != nil {
					return fmt.Errorf("prune workflow run: %w", err)
				}
			}
		}
	}
	return nil
}

func (r *fsRepository) LoadRun(ctx context.Context, id, runID string) (RunDTO, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, id)))
	idx, err := r.nodeIndex(ctx, id)
	if err != nil {
		unlock()
		return RunDTO{}, err
	}
	if idx.file.TrashedAt != "" {
		unlock()
		return RunDTO{}, ErrNotFound
	}
	// 只保留旧内联档案的兼容读取，不复制完整定义。
	f := idx.file
	unlock()
	if f.LastRun != nil && f.LastRun.ID == runID {
		return cloneNodeValue(*f.LastRun)
	}
	for _, run := range f.Runs {
		if run.ID == runID {
			return cloneNodeValue(run)
		}
	}
	if !safeRunID(id) || !safeRunID(runID) {
		return RunDTO{}, ErrRunNotFound
	}
	data, err := os.ReadFile(filepath.Join(r.runDir(ctx, id), runID+".json"))
	if os.IsNotExist(err) {
		return RunDTO{}, ErrRunNotFound
	}
	if err != nil {
		return RunDTO{}, fmt.Errorf("read workflow run: %w", err)
	}
	var run RunDTO
	if err := json.Unmarshal(data, &run); err != nil {
		return run, fmt.Errorf("parse workflow run: %w", err)
	}
	return run, nil
}

func (r *fsRepository) Summaries(ctx context.Context) ([]WorkflowListItem, error) {
	entries, err := os.ReadDir(r.ownerRoot(ctx))
	if os.IsNotExist(err) {
		return []WorkflowListItem{}, nil
	}
	if err != nil {
		return nil, err
	}
	items := []WorkflowListItem{}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasPrefix(entry.Name(), "wf_") || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		f, err := r.LoadDefinition(ctx, strings.TrimSuffix(entry.Name(), ".json"))
		if err != nil {
			continue
		}
		items = append(items, WorkflowListItem{ID: f.Workflow.ID, Name: f.Workflow.Name, NodeCount: len(f.Workflow.Nodes), UpdatedAt: f.Workflow.UpdatedAt})
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].UpdatedAt == items[j].UpdatedAt {
			return items[i].ID > items[j].ID
		}
		return items[i].UpdatedAt > items[j].UpdatedAt
	})
	return items, nil
}

func (r *fsRepository) RunSummaries(ctx context.Context, id string) ([]RunSummaryDTO, error) {
	f, err := r.LoadDefinition(ctx, id)
	if err != nil {
		return nil, err
	}
	if f.RunSummaries != nil {
		return f.RunSummaries, nil
	}
	// 旧版文件只在首次读取摘要时走兼容路径。
	f, err = r.Load(ctx, id)
	if err != nil {
		return nil, err
	}
	items := []RunSummaryDTO{}
	for _, run := range f.Runs {
		items = append(items, RunSummaryDTO{ID: run.ID, Status: run.Status, StartedAt: run.StartedAt, NodeCount: len(run.States)})
	}
	return items, nil
}
