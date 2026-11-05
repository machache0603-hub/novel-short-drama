package asset

import (
	"context"
	"os"
	"strconv"
	"strings"
	"time"
)

func (r *fsRepository) DownloadStates(ctx context.Context) ([]DownloadStateDTO, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	owner := r.ownerID(ctx)
	out := []DownloadStateDTO{}
	for key, m := range r.meta {
		if m.OwnerID != owner || m.Download == nil {
			continue
		}
		p := key
		if owner != r.legacyOwnerID {
			_, p, _ = strings.Cut(key, "|")
		}
		if info, err := os.Stat(r.abs(owner, p)); err == nil && !info.IsDir() {
			out = append(out, *m.Download)
		}
	}
	return out, nil
}
func (r *fsRepository) MarkDownloaded(ctx context.Context, id string, req DownloadMarkReq) (DownloadStateDTO, error) {
	if err := ctx.Err(); err != nil {
		return DownloadStateDTO{}, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	owner := r.ownerID(ctx)
	p, ok := r.pathByIDLocked(owner, id)
	if !ok {
		return DownloadStateDTO{}, ErrNotFound
	}
	if info, err := os.Stat(r.abs(owner, p)); err != nil || info.IsDir() {
		return DownloadStateDTO{}, ErrNotFound
	}
	key := r.metaKey(owner, p)
	before := r.meta[key]
	if strconv.FormatInt(before.ContentRevision, 10) != req.Version {
		return DownloadStateDTO{}, errDownloadState
	}
	if before.Download != nil && before.Download.Status == "saved" {
		return *before.Download, nil
	}
	mark := DownloadStateDTO{AssetID: id, Version: req.Version, Status: req.Status, At: time.Now().UTC().Format(time.RFC3339Nano)}
	next := *before
	next.Download = &mark
	r.meta[key] = &next
	if err := r.persistLocked(); err != nil {
		r.meta[key] = before
		return DownloadStateDTO{}, err
	}
	return mark, nil
}
