package repository

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// VisitUsageHistory 只读导入已有历史，既不缩短运行历史，也不写回画布。
func VisitUsageHistory(ctx context.Context, repo *FSRepository, pool *pgxpool.Pool, visit func(WorkflowFile) error) error {
	if pool != nil {
		var cursor int64
		for {
			rows, err := pool.Query(ctx, `SELECT w.id,w.user_id,w.data,COALESCE((SELECT jsonb_agg(r.data) FROM workflow_runs r WHERE r.workflow_id=w.id),'[]'::jsonb) FROM workflows w WHERE w.id>$1 ORDER BY w.id LIMIT 10`, cursor)
			if err != nil {
				return err
			}
			files := []WorkflowFile{}
			for rows.Next() {
				var data, runs []byte
				var owner int64
				if err = rows.Scan(&cursor, &owner, &data, &runs); err != nil {
					break
				}
				var f WorkflowFile
				if err = json.Unmarshal(data, &f); err != nil {
					break
				}
				f.OwnerID = owner
				var archived []domain.RunDTO
				if err = json.Unmarshal(runs, &archived); err != nil {
					break
				}
				f.Runs = append(f.Runs, archived...)
				files = append(files, f)
			}
			rows.Close()
			if err != nil {
				return err
			}
			if err = rows.Err(); err != nil {
				return err
			}
			if len(files) == 0 {
				return nil
			}
			for _, f := range files {
				if err = visit(f); err != nil {
					return err
				}
			}
		}
	}
	return filepath.WalkDir(repo.Root(), func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			if entry.Name() == ".runs" || entry.Name() == "usage-records" {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasPrefix(entry.Name(), "wf_") || !strings.HasSuffix(entry.Name(), ".json") {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		var f WorkflowFile
		if err = json.Unmarshal(data, &f); err != nil {
			return err
		}
		if f.OwnerID == 0 {
			f.OwnerID = repo.legacyOwnerID
		}
		ownerCtx := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: f.OwnerID})
		entries, err := os.ReadDir(repo.RunDir(ownerCtx, f.Workflow.ID))
		if err != nil && !os.IsNotExist(err) {
			return err
		}
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
				continue
			}
			run, err := repo.LoadRun(ownerCtx, f.Workflow.ID, strings.TrimSuffix(e.Name(), ".json"))
			if err != nil {
				return err
			}
			f.Runs = append(f.Runs, run)
		}
		return visit(f)
	})
}
