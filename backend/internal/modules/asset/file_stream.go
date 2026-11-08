package asset

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
)

// Open a stable descriptor, not a whole-file byte slice. Writers replace files
// atomically, so an in-flight Range response retains its original version.
func (r *fsRepository) OpenContent(ctx context.Context, id string) (assetEntity, readSeekCloser, string, error) {
	if err := ctx.Err(); err != nil {
		return assetEntity{}, nil, "", err
	}
	owner := r.ownerID(ctx)
	unlock := r.contentLocks.Lock(owner)
	defer unlock()
	r.mu.Lock()
	p, ok := r.pathByIDLocked(owner, id)
	if !ok {
		r.mu.Unlock()
		return assetEntity{}, nil, "", ErrNotFound
	}
	m := *r.meta[r.metaKey(owner, p)]
	f, err := openAssetStream(r.abs(owner, p))
	r.mu.Unlock()
	if err != nil {
		return assetEntity{}, nil, "", err
	}
	fail := func(e error) (assetEntity, readSeekCloser, string, error) {
		_ = f.Close()
		return assetEntity{}, nil, "", e
	}
	info, err := f.Stat()
	if err != nil {
		return fail(err)
	}
	if !info.Mode().IsRegular() {
		return fail(ErrNotFound)
	}
	if len(m.SHA256) != 64 || m.HashSize != info.Size() || m.HashModTime != info.ModTime().UnixNano() {
		h := sha256.New()
		if _, err = io.Copy(h, &contextReader{ctx: ctx, r: f}); err != nil {
			return fail(err)
		}
		if _, err = f.Seek(0, io.SeekStart); err != nil {
			return fail(err)
		}
		digest := fmt.Sprintf("%x", h.Sum(nil))
		contentChanged := m.SHA256 != "" && m.SHA256 != digest
		if contentChanged {
			m.ContentRevision++
			m.Download = nil
		}
		m.SHA256, m.HashSize, m.HashModTime = digest, info.Size(), info.ModTime().UnixNano()
		r.mu.Lock()
		// A concurrent rename/delete cannot restore a removed entry or stale path.
		if currentPath, exists := r.pathByIDLocked(owner, id); exists {
			current := r.meta[r.metaKey(owner, currentPath)]
			if current.ContentRevision == m.ContentRevision || current.ContentRevision+1 == m.ContentRevision {
				current.ContentRevision = m.ContentRevision
				// Hashing a legacy file must not erase a download marker saved
				// concurrently while the shared metadata lock was released.
				if contentChanged {
					current.Download = nil
				}
				current.SHA256, current.HashSize, current.HashModTime = m.SHA256, m.HashSize, m.HashModTime
				err = r.persistLocked()
			}
		}
		r.mu.Unlock()
		if err != nil {
			return fail(err)
		}
	}
	e := assetEntity{ID: id, Path: p, Kind: kindOf(p), Mime: mimeOf(p), Size: info.Size(), UpdatedAt: info.ModTime(), Tags: append([]string{}, m.Tags...), Order: m.Order, ContentVersion: strconv.FormatInt(m.ContentRevision, 10)}
	return e, f, m.SHA256, nil
}

type contextReader struct {
	ctx context.Context
	r   io.Reader
}

func (r *contextReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.r.Read(p)
}

func (r *fsRepository) ContentSnapshot(ctx context.Context, id string) (assetEntity, []byte, error) {
	e, body, _, err := r.OpenContent(ctx, id)
	if err != nil {
		return assetEntity{}, nil, err
	}
	defer body.Close()
	data, err := io.ReadAll(&contextReader{ctx: ctx, r: body})
	return e, data, err
}

// Stage bulk I/O outside the shared metadata lock; only the final rename and
// metadata update need serialization. Never truncate a file held by a reader.
func stageAssetFile(abs string, data []byte) (string, error) {
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		return "", err
	}
	f, err := os.CreateTemp(filepath.Dir(abs), ".asset-write-*")
	if err != nil {
		return "", err
	}
	name := f.Name()
	defer func() {
		_ = f.Close()
		if err != nil {
			_ = os.Remove(name)
		}
	}()
	if _, err = f.Write(data); err != nil {
		return "", err
	}
	if err = f.Sync(); err != nil {
		return "", err
	}
	if err = f.Close(); err != nil {
		return "", err
	}
	return name, nil
}
