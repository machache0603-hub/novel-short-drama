package asset

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/keylock"
)

// fsRepository 未配置数据库时的本地文件系统回落:文件按目录结构存放在 root 下,
// 业务 id 与标签存 root/.assets-meta.json(隐藏文件,不会出现在资产列表里)。
type fsRepository struct {
	root          string
	legacyOwnerID int64
	contentLocks  keylock.Locks

	mu   sync.Mutex
	meta map[string]*fsMeta // path → meta
}

type fsMeta struct {
	SHA256          string            `json:"sha256,omitempty"`
	HashSize        int64             `json:"hashSize,omitempty"`
	HashModTime     int64             `json:"hashModTime,omitempty"`
	ContentRevision int64             `json:"contentRevision,omitempty"`
	Download        *DownloadStateDTO `json:"download,omitempty"`
	ID              string            `json:"id"`
	OwnerID         int64             `json:"ownerId"`
	Tags            []string          `json:"tags"`
	Order           float64           `json:"order,omitempty"`
}

func newFSRepository(root string, ownerIDs ...int64) (*fsRepository, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, fmt.Errorf("resolve asset data dir %s: %w", root, err)
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return nil, fmt.Errorf("create asset data dir %s: %w", abs, err)
	}
	legacyOwnerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		legacyOwnerID = ownerIDs[0]
	}
	r := &fsRepository{root: abs, legacyOwnerID: legacyOwnerID, meta: map[string]*fsMeta{}}
	data, err := os.ReadFile(r.metaPath())
	if err == nil {
		if err := json.Unmarshal(data, &r.meta); err != nil {
			return nil, fmt.Errorf("parse assets meta: %w", err)
		}
		for _, m := range r.meta {
			if m.OwnerID == 0 {
				m.OwnerID = legacyOwnerID
			}
		}
	} else if !os.IsNotExist(err) {
		return nil, fmt.Errorf("read assets meta: %w", err)
	}
	return r, nil
}

func (r *fsRepository) metaPath() string { return filepath.Join(r.root, ".assets-meta.json") }

func (r *fsRepository) ownerID(ctx context.Context) int64 {
	if u, ok := ctxutil.CurrentUser(ctx); ok && u.ID > 0 {
		return u.ID
	}
	return r.legacyOwnerID
}

func (r *fsRepository) ownerRoot(ownerID int64) string {
	if ownerID == r.legacyOwnerID {
		return r.root
	}
	return filepath.Join(r.root, ".users", fmt.Sprintf("%d", ownerID))
}

func (r *fsRepository) metaKey(ownerID int64, p string) string {
	if ownerID == r.legacyOwnerID {
		return p
	}
	return fmt.Sprintf("%d|%s", ownerID, p)
}

func (r *fsRepository) abs(ownerID int64, rel string) string {
	return filepath.Join(r.ownerRoot(ownerID), filepath.FromSlash(rel))
}

func (r *fsRepository) persistLocked() error {
	data, err := json.MarshalIndent(r.meta, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal assets meta: %w", err)
	}
	f, err := os.CreateTemp(r.root, ".assets-meta-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err != nil {
		f.Close()
		return err
	}
	if err = f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	return os.Rename(f.Name(), r.metaPath())
}

// metaOf 取路径对应的元数据,缺失时补建(为磁盘上已有文件生成 id)。
func (r *fsRepository) metaOf(ownerID int64, p string) *fsMeta {
	key := r.metaKey(ownerID, p)
	if m, ok := r.meta[key]; ok {
		return m
	}
	m := &fsMeta{ID: "as_" + randHex(6), OwnerID: ownerID, Tags: []string{}}
	r.meta[key] = m
	return m
}

func (r *fsRepository) All(ctx context.Context) ([]assetEntity, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	ownerID := r.ownerID(ctx)
	ownerRoot := r.ownerRoot(ownerID)
	if err := os.MkdirAll(ownerRoot, 0o755); err != nil {
		return nil, fmt.Errorf("create owner asset dir: %w", err)
	}
	var out []assetEntity
	changed := false
	err := filepath.WalkDir(ownerRoot, func(p string, d os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if p == ownerRoot {
			return nil
		}
		if strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(ownerRoot, p)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		key := r.metaKey(ownerID, rel)
		if _, ok := r.meta[key]; !ok {
			changed = true
		}
		m := r.metaOf(ownerID, rel)
		e := assetEntity{ContentVersion: strconv.FormatInt(m.ContentRevision, 10), ID: m.ID, Path: rel, IsDir: d.IsDir(), Tags: m.Tags, Order: m.Order}
		if info, err := d.Info(); err == nil {
			e.UpdatedAt = info.ModTime()
			if !d.IsDir() {
				e.Size = info.Size()
			}
		}
		if !d.IsDir() {
			e.Kind = kindOf(rel)
			e.Mime = mimeOf(rel)
		}
		out = append(out, e)
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("walk assets: %w", err)
	}
	if changed {
		if err := r.persistLocked(); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (r *fsRepository) pathByIDLocked(ownerID int64, id string) (string, bool) {
	for p, m := range r.meta {
		if m.OwnerID == ownerID && m.ID == id {
			if ownerID != r.legacyOwnerID {
				_, logical, ok := strings.Cut(p, "|")
				if ok {
					return logical, true
				}
			}
			return p, true
		}
	}
	return "", false
}

func (r *fsRepository) Get(ctx context.Context, id string) (assetEntity, error) {
	all, err := r.All(ctx)
	if err != nil {
		return assetEntity{}, err
	}
	for _, e := range all {
		if e.ID == id && !e.IsDir {
			return e, nil
		}
	}
	return assetEntity{}, ErrNotFound
}

func (r *fsRepository) Content(ctx context.Context, id string) ([]byte, error) {
	e, err := r.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(r.abs(r.ownerID(ctx), e.Path))
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", e.Path, err)
	}
	return data, nil
}

func (r *fsRepository) EnsureDir(ctx context.Context, dirPath string) error {
	if err := os.MkdirAll(r.abs(r.ownerID(ctx), dirPath), 0o755); err != nil {
		return fmt.Errorf("mkdir %s: %w", dirPath, err)
	}
	return nil
}

func (r *fsRepository) InsertFile(ctx context.Context, e assetEntity, content []byte) error {
	ownerID := r.ownerID(ctx)
	unlock := r.contentLocks.Lock(ownerID)
	defer unlock()
	abs := r.abs(ownerID, e.Path)
	staged, err := stageAssetFile(abs, content)
	if err != nil {
		return err
	}
	defer os.Remove(staged)
	digest := fmt.Sprintf("%x", sha256.Sum256(content))
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := replaceAssetFile(staged, abs); err != nil {
		return err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return err
	}
	r.meta[r.metaKey(ownerID, e.Path)] = &fsMeta{ID: e.ID, OwnerID: ownerID, Tags: e.Tags, SHA256: digest, HashSize: info.Size(), HashModTime: info.ModTime().UnixNano()}
	return r.persistLocked()
}

func (r *fsRepository) UpdateContent(ctx context.Context, id string, content []byte) error {
	ownerID := r.ownerID(ctx)
	unlock := r.contentLocks.Lock(ownerID)
	defer unlock()
	r.mu.Lock()
	p, ok := r.pathByIDLocked(ownerID, id)
	r.mu.Unlock()
	if !ok {
		return ErrNotFound
	}
	staged, err := stageAssetFile(r.abs(ownerID, p), content)
	if err != nil {
		return err
	}
	defer os.Remove(staged)
	digest := fmt.Sprintf("%x", sha256.Sum256(content))
	r.mu.Lock()
	defer r.mu.Unlock()
	p, ok = r.pathByIDLocked(ownerID, id)
	if !ok {
		return ErrNotFound
	}
	key := r.metaKey(ownerID, p)
	before := *r.meta[key]
	next := before
	next.ContentRevision++
	next.Download = nil
	next.SHA256 = ""
	next.HashModTime = 0
	r.meta[key] = &next
	if err := r.persistLocked(); err != nil {
		r.meta[key] = &before
		return err
	}
	if err := replaceAssetFile(staged, r.abs(ownerID, p)); err != nil {
		return err
	}
	info, err := os.Stat(r.abs(ownerID, p))
	if err != nil {
		return err
	}
	next.SHA256, next.HashSize, next.HashModTime = digest, info.Size(), info.ModTime().UnixNano()
	return r.persistLocked()
}

func (r *fsRepository) CopyFile(ctx context.Context, id, newID, newPath string) error {
	data, err := r.Content(ctx, id)
	if err != nil {
		return err
	}
	e, err := r.Get(ctx, id)
	if err != nil {
		return err
	}
	return r.InsertFile(ctx, assetEntity{ID: newID, Path: newPath, Tags: e.Tags}, data)
}

func (r *fsRepository) UpdateMeta(ctx context.Context, id, newPath string, tags []string) error {
	ownerID := r.ownerID(ctx)
	r.mu.Lock()
	defer r.mu.Unlock()
	oldPath, ok := r.pathByIDLocked(ownerID, id)
	if !ok {
		return ErrNotFound
	}
	previous := *r.meta[r.metaKey(ownerID, oldPath)]
	if newPath != oldPath {
		if err := os.Rename(r.abs(ownerID, oldPath), r.abs(ownerID, newPath)); err != nil {
			return fmt.Errorf("rename %s -> %s: %w", oldPath, newPath, err)
		}
		delete(r.meta, r.metaKey(ownerID, oldPath))
	}
	previous.Tags = tags
	r.meta[r.metaKey(ownerID, newPath)] = &previous
	_ = os.Chtimes(r.abs(ownerID, newPath), time.Now(), time.Now())
	return r.persistLocked()
}

func (r *fsRepository) SetOrders(ctx context.Context, pairs []orderPair) error {
	ownerID := r.ownerID(ctx)
	r.mu.Lock()
	defer r.mu.Unlock()
	byID := map[string]*fsMeta{}
	for _, m := range r.meta {
		if m.OwnerID == ownerID {
			byID[m.ID] = m
		}
	}
	for _, p := range pairs {
		if m, ok := byID[p.id]; ok {
			m.Order = p.order
		}
	}
	return r.persistLocked()
}

func (r *fsRepository) Delete(ctx context.Context, id string) error {
	ownerID := r.ownerID(ctx)
	r.mu.Lock()
	defer r.mu.Unlock()
	p, ok := r.pathByIDLocked(ownerID, id)
	if !ok {
		return ErrNotFound
	}
	if err := os.Remove(r.abs(ownerID, p)); err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("remove %s: %w", p, err)
	}
	delete(r.meta, r.metaKey(ownerID, p))
	return r.persistLocked()
}

func (r *fsRepository) RenameDir(ctx context.Context, oldPath, newPath string) error {
	ownerID := r.ownerID(ctx)
	oldAbs := r.abs(ownerID, oldPath)
	newAbs := r.abs(ownerID, newPath)
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, err := os.Stat(oldAbs); err != nil {
		if os.IsNotExist(err) {
			return ErrNotFound
		}
		return fmt.Errorf("stat %s: %w", oldPath, err)
	}
	if _, err := os.Stat(newAbs); err == nil {
		return ErrExists
	} else if !os.IsNotExist(err) {
		return fmt.Errorf("stat %s: %w", newPath, err)
	}
	if err := os.Rename(oldAbs, newAbs); err != nil {
		return fmt.Errorf("rename %s -> %s: %w", oldPath, newPath, err)
	}

	type movedMeta struct {
		oldKey string
		newKey string
		meta   *fsMeta
	}
	moved := []movedMeta{}
	for key, meta := range r.meta {
		if meta.OwnerID != ownerID {
			continue
		}
		logical := key
		if ownerID != r.legacyOwnerID {
			_, logical, _ = strings.Cut(key, "|")
		}
		if logical != oldPath && !strings.HasPrefix(logical, oldPath+"/") {
			continue
		}
		nextPath := newPath + strings.TrimPrefix(logical, oldPath)
		moved = append(moved, movedMeta{oldKey: key, newKey: r.metaKey(ownerID, nextPath), meta: meta})
	}
	for _, item := range moved {
		delete(r.meta, item.oldKey)
	}
	for _, item := range moved {
		r.meta[item.newKey] = item.meta
	}
	if err := r.persistLocked(); err != nil {
		for _, item := range moved {
			delete(r.meta, item.newKey)
			r.meta[item.oldKey] = item.meta
		}
		if rollbackErr := os.Rename(newAbs, oldAbs); rollbackErr != nil {
			return fmt.Errorf("persist renamed dir metadata: %v; rollback rename: %w", err, rollbackErr)
		}
		return fmt.Errorf("persist renamed dir metadata: %w", err)
	}
	return nil
}

func (r *fsRepository) DeleteDir(ctx context.Context, dirPath string) error {
	ownerID := r.ownerID(ctx)
	abs := r.abs(ownerID, dirPath)
	if _, err := os.Stat(abs); err != nil {
		if os.IsNotExist(err) {
			return ErrNotFound
		}
		return fmt.Errorf("stat %s: %w", dirPath, err)
	}
	if err := os.RemoveAll(abs); err != nil {
		return fmt.Errorf("remove dir %s: %w", dirPath, err)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for p, m := range r.meta {
		logical := p
		if ownerID != r.legacyOwnerID {
			_, logical, _ = strings.Cut(p, "|")
		}
		if m.OwnerID == ownerID && (logical == dirPath || strings.HasPrefix(logical, dirPath+"/")) {
			delete(r.meta, p)
		}
	}
	return r.persistLocked()
}

var _ Repository = (*fsRepository)(nil)

func splitSegs(p string) []string { return strings.Split(p, "/") }

func joinSegs(segs []string) string { return strings.Join(segs, "/") }
