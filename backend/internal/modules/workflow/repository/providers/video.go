package providers

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/providers/pricing"
	"context"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"path/filepath"
)

type ManagedVideoProvider struct {
	Catalog       []contract.CatalogVideoModel `json:"catalog,omitempty"`
	AutoSync      *bool                        `json:"autoSync,omitempty"`
	SyncedAt      string                       `json:"syncedAt,omitempty"`
	SyncAttemptAt string                       `json:"syncAttemptAt,omitempty"`
	SyncError     string                       `json:"syncError,omitempty"`
	Prices        map[string]pricing.Price     `json:"prices,omitempty"`
	ID            string                       `json:"id"`
	Protocol      string                       `json:"protocol,omitempty"`
	Name          string                       `json:"name"`
	Base          string                       `json:"base"`
	Key           string                       `json:"key,omitempty"`
	PublicBase    string                       `json:"publicBase"`
	Models        []string                     `json:"models"`
	Enabled       bool                         `json:"enabled"`
}
type VideoProviderStore struct {
	Path string
	Pool *pgxpool.Pool
}

func (s *VideoProviderStore) Load(ctx context.Context) ([]ManagedVideoProvider, error) {
	out := []ManagedVideoProvider{}
	if s.Pool != nil {
		rows, err := s.Pool.Query(ctx, "SELECT config FROM platform_video_providers ORDER BY id")
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var data []byte
			var p ManagedVideoProvider
			if err = rows.Scan(&data); err != nil {
				return nil, err
			}
			if err = json.Unmarshal(data, &p); err != nil {
				return nil, err
			}
			if p.Protocol == "" {
				p.Protocol = seedance.Protocol
			}
			out = append(out, p)
		}
		return out, rows.Err()
	}
	data, err := os.ReadFile(s.Path)
	if os.IsNotExist(err) {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	err = json.Unmarshal(data, &out)
	for i := range out {
		if out[i].Protocol == "" {
			out[i].Protocol = seedance.Protocol
		}
	}
	return out, err
}
func (s *VideoProviderStore) Save(ctx context.Context, items []ManagedVideoProvider) error {
	if s.Pool != nil {
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if _, err = tx.Exec(ctx, "DELETE FROM platform_video_providers"); err != nil {
			return err
		}
		for _, p := range items {
			data, err := json.Marshal(p)
			if err != nil {
				return err
			}
			if _, err = tx.Exec(ctx, "INSERT INTO platform_video_providers(id,config) VALUES($1,$2)", p.ID, data); err != nil {
				return err
			}
		}
		return tx.Commit(ctx)
	}
	data, err := json.Marshal(items)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.Path), ".video-providers-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err = tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err = tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), s.Path)
}
