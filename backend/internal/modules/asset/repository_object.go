package asset

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
	"sync"
	"time"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/objectstore"
)

const objectGracePeriod = 24 * time.Hour

type objectRepository struct {
	legacy     Repository
	catalogs   catalogStore
	objects    objectstore.Store
	mu         sync.Mutex // Only metadata operations; never held during OSS transfer.
	uploadGate chan struct{}
}

func objectOwner(ctx context.Context) (int64, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return 0, err
	}
	u, _ := ctxutil.CurrentUser(ctx)
	return u.ID, nil
}

func (r *objectRepository) load(ctx context.Context, owner int64) (objectCatalog, error) {
	c, found, err := r.catalogs.Load(ctx, owner)
	if err != nil {
		return c, err
	}
	if found {
		if c.Store != r.objects.Identity() {
			return c, errors.New("OSS storage target differs from the persisted asset catalog")
		}
		return c, nil
	}
	entries, err := r.legacy.All(ctx)
	if err != nil {
		return c, err
	}
	marks, err := r.legacy.DownloadStates(ctx)
	if err != nil {
		return c, err
	}
	c = objectCatalog{Store: r.objects.Identity(), Entries: map[string]objectAsset{}, Garbage: map[string]time.Time{}}
	for _, e := range entries {
		e.ContentVersion = contentRevision(e)
		c.Entries[e.ID] = objectAsset{Entity: e}
	}
	for _, mark := range marks {
		if item, ok := c.Entries[mark.AssetID]; ok && item.Entity.ContentVersion == mark.Version {
			item.Download = &mark
			c.Entries[mark.AssetID] = item
		}
	}
	if ctxutil.IsReadOnly(ctx) {
		return c, nil
	}
	if err := r.catalogs.Save(ctx, owner, c, 0); err != nil {
		return c, err
	}
	c.Revision = 1
	return c, nil
}

func (r *objectRepository) snapshot(ctx context.Context) (objectCatalog, error) {
	owner, err := objectOwner(ctx)
	if err != nil {
		return objectCatalog{}, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.load(ctx, owner)
}

func (r *objectRepository) mutate(ctx context.Context, fn func(*objectCatalog) error) error {
	owner, err := objectOwner(ctx)
	if err != nil {
		return err
	}
	if ctxutil.IsReadOnly(ctx) {
		return ErrUnauthorized
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	c, err := r.load(ctx, owner)
	if err != nil {
		return err
	}
	if err := fn(&c); err != nil {
		return err
	}
	return r.catalogs.Save(ctx, owner, c, c.Revision)
}

func (r *objectRepository) entry(ctx context.Context, id string) (objectAsset, error) {
	c, err := r.snapshot(ctx)
	if err != nil {
		return objectAsset{}, err
	}
	e, ok := c.Entries[id]
	if !ok || e.Entity.IsDir {
		return objectAsset{}, ErrNotFound
	}
	owner, _ := objectOwner(ctx)
	if e.Key != "" && !strings.HasPrefix(e.Key, fmt.Sprintf("%s/%d/%s/", r.objects.Prefix(), owner, id)) {
		return objectAsset{}, errors.New("OSS asset owner mismatch")
	}
	return e, nil
}

func (r *objectRepository) All(ctx context.Context) ([]assetEntity, error) {
	c, err := r.snapshot(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]assetEntity, 0, len(c.Entries))
	for _, item := range c.Entries {
		out = append(out, item.Entity)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, nil
}

func (r *objectRepository) Get(ctx context.Context, id string) (assetEntity, error) {
	e, err := r.entry(ctx, id)
	return e.Entity, err
}

func (r *objectRepository) read(ctx context.Context, item objectAsset) ([]byte, error) {
	if item.Key == "" {
		return r.legacy.Content(ctx, item.Entity.ID)
	}
	if item.Entity.Size < 0 || item.Entity.Size > maxFileSize {
		return nil, ErrTooLarge
	}
	body, err := r.objects.OpenRange(ctx, item.Key, 0, item.Entity.Size)
	if err != nil {
		return nil, err
	}
	defer body.Close()
	data, err := io.ReadAll(io.LimitReader(body, item.Entity.Size+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) != item.Entity.Size || fmt.Sprintf("%x", sha256.Sum256(data)) != item.SHA256 {
		return nil, errors.New("OSS asset integrity check failed")
	}
	return data, nil
}

func (r *objectRepository) Content(ctx context.Context, id string) ([]byte, error) {
	e, err := r.entry(ctx, id)
	if err != nil {
		return nil, err
	}
	return r.read(ctx, e)
}

func (r *objectRepository) ContentSnapshot(ctx context.Context, id string) (assetEntity, []byte, error) {
	e, err := r.entry(ctx, id)
	if err != nil {
		return assetEntity{}, nil, err
	}
	data, err := r.read(ctx, e)
	return e.Entity, data, err
}

func pathTaken(c *objectCatalog, p, exceptID string) bool {
	for id, e := range c.Entries {
		if id != exceptID && e.Entity.Path == p {
			return true
		}
	}
	return false
}

func ensureObjectDirs(c *objectCatalog, p string) error {
	if p == "" {
		return nil
	}
	segs := splitSegs(p)
	for i := 1; i <= len(segs); i++ {
		current := joinSegs(segs[:i])
		found := false
		for _, e := range c.Entries {
			if e.Entity.Path != current {
				continue
			}
			if !e.Entity.IsDir {
				return ErrExists
			}
			found = true
			break
		}
		if !found {
			id := "as_" + randHex(6)
			c.Entries[id] = objectAsset{Entity: assetEntity{ID: id, Path: current, IsDir: true, Tags: []string{}, UpdatedAt: time.Now().UTC()}}
		}
	}
	return nil
}

func (r *objectRepository) EnsureDir(ctx context.Context, p string) error {
	return r.mutate(ctx, func(c *objectCatalog) error { return ensureObjectDirs(c, p) })
}

func (r *objectRepository) prepare(ctx context.Context, id string, data []byte, mime string) (string, string, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	owner, err := objectOwner(ctx)
	if err != nil {
		return "", "", err
	}
	if len(data) > maxFileSize {
		return "", "", ErrTooLarge
	}
	// IDs/paths are never used as an unrestricted OSS address.
	if id == "" || strings.ContainsAny(id, "/\\.\x00") {
		return "", "", ErrInvalidPath
	}
	key := fmt.Sprintf("%s/%d/%s/%s", r.objects.Prefix(), owner, id, randHex(16))
	hash := fmt.Sprintf("%x", sha256.Sum256(data))
	// Write intent before uploading. Crashes and ambiguous responses leave a
	// durable cleanup record; no Bucket listing permission is needed.
	err = r.mutate(ctx, func(c *objectCatalog) error { c.Garbage[key] = time.Now().UTC().Add(objectGracePeriod); return nil })
	if err != nil {
		return "", "", err
	}
	select {
	case r.uploadGate <- struct{}{}:
	case <-ctx.Done():
		return "", "", ctx.Err()
	}
	err = r.objects.Put(ctx, key, data, mime)
	<-r.uploadGate
	return key, hash, err
}

func retireObject(c *objectCatalog, e objectAsset) {
	if e.Key != "" {
		c.Garbage[e.Key] = time.Now().UTC().Add(objectGracePeriod)
	}
}

func activateObject(c *objectCatalog, key string) error {
	due, exists := c.Garbage[key]
	if !exists || !time.Now().Before(due) {
		return errCatalogConflict
	}
	delete(c.Garbage, key)
	return nil
}

func (r *objectRepository) InsertFile(ctx context.Context, e assetEntity, data []byte) error {
	key, hash, err := r.prepare(ctx, e.ID, data, e.Mime)
	if err != nil {
		return err
	}
	return r.mutate(ctx, func(c *objectCatalog) error {
		if err := activateObject(c, key); err != nil {
			return err
		}
		if _, exists := c.Entries[e.ID]; exists || pathTaken(c, e.Path, "") {
			return ErrExists
		}
		if err := ensureObjectDirs(c, parentOf(e.Path)); err != nil {
			return err
		}
		e.Size, e.ContentVersion = int64(len(data)), "0"
		e.UpdatedAt = time.Now().UTC()
		c.Entries[e.ID] = objectAsset{Entity: e, Key: key, SHA256: hash}
		delete(c.Garbage, key)
		return nil
	})
}

func (r *objectRepository) UpdateContent(ctx context.Context, id string, data []byte) error {
	before, err := r.entry(ctx, id)
	if err != nil {
		return err
	}
	key, hash, err := r.prepare(ctx, id, data, before.Entity.Mime)
	if err != nil {
		return err
	}
	return r.mutate(ctx, func(c *objectCatalog) error {
		if err := activateObject(c, key); err != nil {
			return err
		}
		e, ok := c.Entries[id]
		if !ok || e.Entity.IsDir {
			return ErrNotFound
		}
		if e.Entity.ContentVersion != before.Entity.ContentVersion {
			return errCatalogConflict
		}
		retireObject(c, e)
		e.Key, e.SHA256, e.Download = key, hash, nil
		e.Entity.Size, e.Entity.UpdatedAt = int64(len(data)), time.Now().UTC()
		e.Entity.ContentVersion = "oss-" + randHex(12)
		c.Entries[id] = e
		delete(c.Garbage, key)
		return nil
	})
}

func (r *objectRepository) CopyFile(ctx context.Context, id, newID, newPath string) error {
	e, data, err := r.ContentSnapshot(ctx, id)
	if err != nil {
		return err
	}
	e.ID, e.Path = newID, newPath
	return r.InsertFile(ctx, e, data)
}

func (r *objectRepository) UpdateMeta(ctx context.Context, id, newPath string, tags []string) error {
	return r.mutate(ctx, func(c *objectCatalog) error {
		e, ok := c.Entries[id]
		if !ok || e.Entity.IsDir {
			return ErrNotFound
		}
		if pathTaken(c, newPath, id) {
			return ErrExists
		}
		if err := ensureObjectDirs(c, parentOf(newPath)); err != nil {
			return err
		}
		e.Entity.Path, e.Entity.Tags, e.Entity.UpdatedAt = newPath, tags, time.Now().UTC()
		c.Entries[id] = e
		return nil
	})
}

func (r *objectRepository) SetOrders(ctx context.Context, pairs []orderPair) error {
	return r.mutate(ctx, func(c *objectCatalog) error {
		for _, pair := range pairs {
			if e, ok := c.Entries[pair.id]; ok {
				e.Entity.Order = pair.order
				c.Entries[pair.id] = e
			}
		}
		return nil
	})
}

func (r *objectRepository) Delete(ctx context.Context, id string) error {
	return r.mutate(ctx, func(c *objectCatalog) error {
		e, ok := c.Entries[id]
		if !ok || e.Entity.IsDir {
			return ErrNotFound
		}
		retireObject(c, e)
		delete(c.Entries, id)
		return nil
	})
}

func inObjectDir(p, dir string) bool { return p == dir || strings.HasPrefix(p, dir+"/") }

func (r *objectRepository) RenameDir(ctx context.Context, oldPath, newPath string) error {
	return r.mutate(ctx, func(c *objectCatalog) error {
		found := false
		for _, e := range c.Entries {
			if e.Entity.IsDir && e.Entity.Path == oldPath {
				found = true
			}
		}
		if !found {
			return ErrNotFound
		}
		if pathTaken(c, newPath, "") || inObjectDir(newPath, oldPath) {
			return ErrExists
		}
		for id, e := range c.Entries {
			if !inObjectDir(e.Entity.Path, oldPath) {
				continue
			}
			e.Entity.Path = newPath + strings.TrimPrefix(e.Entity.Path, oldPath)
			e.Entity.UpdatedAt = time.Now().UTC()
			c.Entries[id] = e
		}
		return nil
	})
}

func (r *objectRepository) DeleteDir(ctx context.Context, dir string) error {
	return r.mutate(ctx, func(c *objectCatalog) error {
		found := false
		for id, e := range c.Entries {
			if inObjectDir(e.Entity.Path, dir) {
				found = true
				retireObject(c, e)
				delete(c.Entries, id)
			}
		}
		if !found {
			return ErrNotFound
		}
		return nil
	})
}

func (r *objectRepository) DownloadStates(ctx context.Context) ([]DownloadStateDTO, error) {
	c, err := r.snapshot(ctx)
	if err != nil {
		return nil, err
	}
	out := []DownloadStateDTO{}
	for _, e := range c.Entries {
		if e.Download != nil {
			out = append(out, *e.Download)
		}
	}
	return out, nil
}

func (r *objectRepository) MarkDownloaded(ctx context.Context, id string, req DownloadMarkReq) (DownloadStateDTO, error) {
	var out DownloadStateDTO
	err := r.mutate(ctx, func(c *objectCatalog) error {
		e, ok := c.Entries[id]
		if !ok || e.Entity.IsDir {
			return ErrNotFound
		}
		if req.Version != e.Entity.ContentVersion {
			return errDownloadState
		}
		if e.Download != nil && e.Download.Status == "saved" {
			out = *e.Download
			return nil
		}
		out = DownloadStateDTO{AssetID: id, Version: req.Version, Status: req.Status, At: time.Now().UTC().Format(time.RFC3339Nano)}
		e.Download = &out
		c.Entries[id] = e
		return nil
	})
	return out, err
}

var _ Repository = (*objectRepository)(nil)

func (r *objectRepository) ContentIdentity(ctx context.Context, id string) (assetEntity, string, error) {
	e, err := r.entry(ctx, id)
	return e.Entity, e.SHA256, err
}
