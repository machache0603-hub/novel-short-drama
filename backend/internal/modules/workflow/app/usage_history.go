package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func (s *service) importUsageHistory(ctx context.Context, fsRepo *repository.FSRepository, pool *pgxpool.Pool) error {
	marker := filepath.Join(fsRepo.Root(), "usage-records", ".history-imported-v1")
	if _, err := os.Stat(marker); err == nil {
		return nil
	} else if !os.IsNotExist(err) {
		return err
	}
	err := repository.VisitUsageHistory(ctx, fsRepo, pool, func(f repository.WorkflowFile) error {
		if f.LastRun != nil {
			f.Runs = append(f.Runs, *f.LastRun)
		}
		nodes := map[string]NodeDTO{}
		for _, n := range f.Workflow.Nodes {
			nodes[n.ID] = n
		}
		for _, run := range f.Runs {
			for nodeID, state := range run.States {
				// 复用的输出不是一次新的模型请求。
				if state.Status == "idle" || state.GenerationID != "" && state.GenerationID != run.ID+":"+nodeID {
					continue
				}
				n := nodes[nodeID]
				if n.Role == roleImage || n.IO && n.Role != roleVideo || n.MediaDisplayOnly {
					continue
				}
				r := legacyUsage(f, n, nodeID, run.ID, run.StartedAt, state)
				for _, entry := range run.Logs {
					if n.Title != "" && containsUsageTitle(entry.Message, n.Title) {
						r.Events = append(r.Events, domain.UsageEvent{Time: entry.Time, Level: entry.Level, Message: cleanUsageText(entry.Message, nil)})
					}
				}
				if err := s.saveLegacyUsage(ctx, r); err != nil {
					return err
				}
			}
		}
		for _, n := range f.Workflow.Nodes {
			if n.IO && n.Role != roleImage && n.Role != roleVideo || n.MediaDisplayOnly {
				continue
			}
			for _, old := range n.ResultHistory {
				if err := s.saveLegacyUsage(ctx, legacyUsage(f, n, n.ID, old.RunID, old.CreatedAt, old.State)); err != nil {
					return err
				}
			}
			for _, old := range n.ImageHistory {
				if old.Source != "generated" {
					continue
				}
				r := legacyUsage(f, n, n.ID, old.ID, old.CreatedAt, NodeRunDTO{Status: "done"})
				r.Kind = "image"
				r.Model = old.Model
				if err := s.saveLegacyUsage(ctx, r); err != nil {
					return err
				}
			}
			if n.ImageGeneration != nil && n.ImageGeneration.Status != "succeeded" {
				job := n.ImageGeneration
				r := legacyUsage(f, n, n.ID, job.ID, f.Workflow.UpdatedAt, NodeRunDTO{Status: job.Status, Error: job.Error, Usage: job.Usage})
				r.Kind = "image"
				if err := s.saveLegacyUsage(ctx, r); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(marker), 0700); err != nil {
		return err
	}
	return os.WriteFile(marker, []byte(time.Now().UTC().Format(time.RFC3339Nano)), 0600)
}

func containsUsageTitle(message, title string) bool {
	return strings.Contains(message, "「"+title+"」")
}

func legacyUsage(f repository.WorkflowFile, n NodeDTO, nodeID, runID, created string, state NodeRunDTO) domain.UsageRecord {
	hash := sha256.Sum256([]byte(fmt.Sprintf("%d/%s/%s/%s", f.OwnerID, f.Workflow.ID, runID, nodeID)))
	if _, err := time.Parse(time.RFC3339Nano, created); err != nil {
		created = f.Workflow.UpdatedAt
	}
	if _, err := time.Parse(time.RFC3339Nano, created); err != nil {
		created = time.Now().UTC().Format(time.RFC3339Nano)
	}
	status := state.Status
	switch status {
	case "done", "succeeded":
		status = "succeeded"
	case "failed":
	default:
		status = "interrupted"
	}
	kind := "text"
	if n.Role == roleVideo {
		kind = "video"
	}
	r := domain.UsageRecord{ID: "ur_legacy_" + hex.EncodeToString(hash[:16]), UserID: f.OwnerID, UserName: fmt.Sprintf("用户 #%d", f.OwnerID), Kind: kind, Title: n.Title, Model: n.Model, WorkflowID: f.Workflow.ID, NodeID: nodeID, RunID: runID, Status: status, CreatedAt: created, DurationMs: state.DurationMs, Error: cleanUsageText(state.Error, nil), Usage: state.Usage, Historical: true}
	if state.InputSnapshot != nil {
		r.Model = state.InputSnapshot.Model
	}
	if r.Title == "" {
		r.Title = nodeID
	}
	r.Events = []domain.UsageEvent{{Time: created, Level: "info", Message: "从已有运行历史导入；仅包含当时保存的数据，部分时间、费用和日志可能缺失"}}
	if r.Error != "" {
		r.Events = append(r.Events, domain.UsageEvent{Time: created, Level: "error", Message: r.Error})
	}
	return r
}

func (s *service) saveLegacyUsage(ctx context.Context, r domain.UsageRecord) error {
	if strings.HasPrefix(r.RunID, "br_") {
		if _, err := s.usage.Get(ctx, browserUsageID(r.UserID, r.RunID)); err == nil {
			return nil
		} else if !errors.Is(err, repository.ErrUsageNotFound) {
			return err
		}
	}
	_, err := s.usage.Get(ctx, r.ID)
	if err == nil {
		return nil
	}
	if !errors.Is(err, repository.ErrUsageNotFound) {
		return err
	}
	r.Title = cleanUsageText(r.Title, nil)
	r.Model = cleanUsageText(r.Model, nil)
	trace := &usageTrace{s: s, r: r}
	trace.loadSecrets()
	return trace.persistLocked()
}
