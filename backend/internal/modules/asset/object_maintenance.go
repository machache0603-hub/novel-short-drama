package asset

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"backend/internal/pkg/ctxutil"
)

func (r *fsRepository) assetOwners(ctx context.Context) ([]int64, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	seen := map[int64]bool{r.legacyOwnerID: true}
	for _, m := range r.meta {
		if m.OwnerID > 0 {
			seen[m.OwnerID] = true
		}
	}
	entries, err := os.ReadDir(filepath.Join(r.root, ".users"))
	if err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	for _, e := range entries {
		id, err := strconv.ParseInt(e.Name(), 10, 64)
		if err == nil && id > 0 && e.IsDir() {
			seen[id] = true
		}
	}
	var out []int64
	for id := range seen {
		out = append(out, id)
	}
	return out, nil
}

func (r *pgRepository) assetOwners(ctx context.Context) ([]int64, error) {
	rows, err := r.pool.Query(ctx, `SELECT DISTINCT user_id FROM assets ORDER BY user_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		if id > 0 {
			out = append(out, id)
		}
	}
	return out, rows.Err()
}

func (r *objectRepository) owners(ctx context.Context) ([]int64, error) {
	out, err := r.catalogs.Owners(ctx)
	if err != nil {
		return nil, err
	}
	legacy, err := r.legacy.(interface {
		assetOwners(context.Context) ([]int64, error)
	}).assetOwners(ctx)
	if err != nil {
		return nil, err
	}
	seen := map[int64]bool{}
	for _, id := range append(out, legacy...) {
		seen[id] = true
	}
	out = nil
	for id := range seen {
		out = append(out, id)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out, nil
}

func (r *objectRepository) migrateOne(ctx context.Context, before objectAsset) error {
	data, err := r.legacy.Content(ctx, before.Entity.ID)
	if err != nil {
		return err
	}
	if int64(len(data)) != before.Entity.Size {
		return fmt.Errorf("legacy asset size changed")
	}
	key, hash, err := r.prepare(ctx, before.Entity.ID, data, before.Entity.Mime)
	if err != nil {
		return err
	}
	// Verify the stored bytes before changing authority. This extra read runs
	// over the intranet and is only needed once for each legacy asset.
	body, err := r.objects.OpenRange(ctx, key, 0, int64(len(data)))
	if err != nil {
		return err
	}
	h := sha256.New()
	n, readErr := io.Copy(h, io.LimitReader(body, int64(len(data))+1))
	closeErr := body.Close()
	if readErr != nil {
		return readErr
	}
	if closeErr != nil {
		return closeErr
	}
	if n != int64(len(data)) || fmt.Sprintf("%x", h.Sum(nil)) != hash {
		return fmt.Errorf("migrated OSS asset checksum mismatch")
	}
	return r.mutate(ctx, func(c *objectCatalog) error {
		if err := activateObject(c, key); err != nil {
			return err
		}
		e, ok := c.Entries[before.Entity.ID]
		if !ok || e.Key != "" || e.Entity.ContentVersion != before.Entity.ContentVersion {
			return errCatalogConflict
		}
		e.Key, e.SHA256 = key, hash
		c.Entries[e.Entity.ID] = e // Preserve ID, version, tags, order, dates and download marks.
		delete(c.Garbage, key)
		return nil
	})
}

func (r *objectRepository) cleanup(ctx context.Context, now time.Time) error {
	c, err := r.snapshot(ctx)
	if err != nil {
		return err
	}
	owner, _ := objectOwner(ctx)
	prefix := fmt.Sprintf("%s/%d/", r.objects.Prefix(), owner)
	for key, due := range c.Garbage {
		if now.Before(due) {
			continue
		}
		if !strings.HasPrefix(key, prefix) {
			return fmt.Errorf("invalid owner in OSS cleanup record")
		}
		for _, e := range c.Entries {
			if e.Key == key {
				return fmt.Errorf("refusing to delete an active OSS object")
			}
		}
		if err := r.objects.Delete(ctx, key); err != nil {
			return err
		}
		if err := r.mutate(ctx, func(next *objectCatalog) error {
			if next.Garbage[key].Equal(due) {
				delete(next.Garbage, key)
			}
			return nil
		}); err != nil {
			return err
		}
	}
	return nil
}

// StartObjectMaintenance migrates legacy bodies serially and retries deferred
// deletions. It never submits generation jobs or deletes legacy local files.
func (m *Module) StartObjectMaintenance(ctx context.Context, logger *slog.Logger) {
	r, ok := m.svc.repo.(*objectRepository)
	if !ok {
		return
	}
	go func() {
		for {
			owners, err := r.owners(ctx)
			if err != nil {
				logger.Warn("OSS asset owner scan failed")
			}
			migrated, failed := 0, 0
			for _, owner := range owners {
				if ctx.Err() != nil {
					return
				}
				ownerCtx := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: owner, Role: "user"})
				c, err := r.snapshot(ownerCtx)
				if err != nil {
					logger.Warn("OSS asset catalog unavailable", "owner", owner)
					continue
				}
				for _, e := range c.Entries {
					if e.Entity.IsDir || e.Key != "" {
						continue
					}
					jobCtx, cancel := context.WithTimeout(ownerCtx, 10*time.Minute)
					err := r.migrateOne(jobCtx, e)
					cancel()
					if ctx.Err() != nil {
						return
					}
					if err != nil {
						failed++
						logger.Warn("OSS asset migration deferred", "owner", owner, "asset", e.Entity.ID)
						if failed >= 3 {
							break
						}
					} else {
						migrated++
					}
					if migrated > 0 && migrated%25 == 0 {
						logger.Info("OSS asset migration progress", "migrated", migrated)
					}
				}
				if err := r.cleanup(ownerCtx, time.Now()); err != nil {
					logger.Warn("OSS asset cleanup deferred", "owner", owner)
				}
				if failed >= 3 {
					break
				}
			}
			if migrated > 0 || failed > 0 {
				logger.Info("OSS asset migration pass", "migrated", migrated, "deferred", failed)
			}
			timer := time.NewTimer(5 * time.Minute)
			select {
			case <-ctx.Done():
				timer.Stop()
				return
			case <-timer.C:
			}
		}
	}()
}
