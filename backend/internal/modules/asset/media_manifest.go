package asset

import (
	"context"
	"crypto/sha256"
	"fmt"
	"strings"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
)

type MediaAssetDTO struct {
	ID       string  `json:"id"`
	Version  string  `json:"version"`
	Kind     string  `json:"kind"`
	Mime     string  `json:"mime"`
	Size     int64   `json:"size"`
	Duration float64 `json:"duration,omitempty"`
	Width    int     `json:"width,omitempty"`
	Height   int     `json:"height,omitempty"`
}
type MediaManifestDTO struct {
	OwnerID int64           `json:"ownerId"`
	Assets  []MediaAssetDTO `json:"assets"`
}
type MediaIdentityDTO struct {
	MediaAssetDTO
	SHA256 string `json:"sha256"`
}

type mediaService interface {
	MediaManifest(context.Context, []string) (MediaManifestDTO, error)
	MediaIdentity(context.Context, string) (MediaIdentityDTO, error)
}

func contentRevision(e assetEntity) string {
	if e.ContentVersion != "" {
		return e.ContentVersion
	}
	return fmt.Sprintf("legacy-%d-%d", e.UpdatedAt.UnixNano(), e.Size)
}

func mediaAsset(e assetEntity) MediaAssetDTO {
	return MediaAssetDTO{ID: e.ID, Version: contentRevision(e), Kind: e.Kind, Mime: e.Mime, Size: e.Size}
}

func (s *service) MediaManifest(ctx context.Context, ids []string) (MediaManifestDTO, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return MediaManifestDTO{}, err
	}
	if len(ids) == 0 || len(ids) > 100 {
		return MediaManifestDTO{}, errs.InvalidParam(70011, "一次最多核验 100 个素材")
	}
	wanted := make(map[string]bool, len(ids))
	for _, id := range ids {
		if len(id) == 0 || len(id) > 120 || strings.ContainsAny(id, "/\\\x00") {
			return MediaManifestDTO{}, ErrInvalidPath
		}
		wanted[id] = true
	}
	var entries []assetEntity
	var err error
	if repo, ok := s.repo.(interface {
		MediaEntries(context.Context, []string) ([]assetEntity, error)
	}); ok {
		entries, err = repo.MediaEntries(ctx, ids)
	} else {
		entries, err = s.repo.All(ctx)
	}
	if err != nil {
		return MediaManifestDTO{}, err
	}
	u, _ := ctxutil.CurrentUser(ctx)
	result := MediaManifestDTO{OwnerID: u.ID, Assets: []MediaAssetDTO{}}
	for _, e := range entries {
		if !wanted[e.ID] || e.IsDir {
			continue
		}
		item := mediaAsset(e)
		if record, ok := s.derived.read(ctx, u.ID, e.ID, item.Version, "media"); ok {
			item.Duration, item.Width, item.Height = record.Duration, record.Width, record.Height
		}
		result.Assets = append(result.Assets, item)
	}
	return result, nil
}

func (s *service) MediaIdentity(ctx context.Context, id string) (MediaIdentityDTO, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return MediaIdentityDTO{}, err
	}
	if repo, ok := s.repo.(interface {
		ContentIdentity(context.Context, string) (assetEntity, string, error)
	}); ok {
		e, hash, err := repo.ContentIdentity(ctx, id)
		if err != nil {
			return MediaIdentityDTO{}, err
		}
		if len(hash) == 64 {
			return MediaIdentityDTO{mediaAsset(e), hash}, nil
		}
	}
	e, err := s.repo.Get(ctx, id)
	if err != nil {
		return MediaIdentityDTO{}, err
	}
	u, _ := ctxutil.CurrentUser(ctx)
	item := mediaAsset(e)
	if record, ok := s.derived.read(ctx, u.ID, id, item.Version, "identity"); ok && len(record.SHA256) == 64 {
		return MediaIdentityDTO{item, record.SHA256}, nil
	}
	dto, data, err := s.File(ctx, id)
	if err != nil {
		return MediaIdentityDTO{}, err
	}
	item.Version, item.Size, item.Mime = dto.ContentVersion, dto.Size, dto.Mime
	digest := fmt.Sprintf("%x", sha256.Sum256(data))
	s.derived.write(ctx, u.ID, id, "identity", derivativeRecord{Version: item.Version, SHA256: digest})
	return MediaIdentityDTO{item, digest}, nil
}
