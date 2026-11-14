package providers

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/providers/pricing"
	"context"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"os"
	"path/filepath"
)

type ManagedImageProvider struct {
	ReferenceLimits *contract.ImageReferenceLimits `json:"referenceLimits,omitempty"`
	Prices          map[string]pricing.Price       `json:"prices,omitempty"`
	Protocol        string                         `json:"protocol"`
	UnitPrice       string                         `json:"unitPrice,omitempty"`
	ID              string                         `json:"id"`
	Name            string                         `json:"name"`
	Base            string                         `json:"base"`
	Key             string                         `json:"key,omitempty"`
	PublicBase      string                         `json:"publicBase"`
	Models          []string                       `json:"models"`
	Enabled         bool                           `json:"enabled"`
}
type ImageProviderStore struct {
	Path string
	Pool *pgxpool.Pool
}

func (s *ImageProviderStore) Load(ctx context.Context) ([]ManagedImageProvider, error) {
	out := []ManagedImageProvider{}
	if s.Pool != nil {
		rows, err := s.Pool.Query(ctx, "SELECT config FROM platform_image_providers ORDER BY id")
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var data []byte
			var p ManagedImageProvider
			if err = rows.Scan(&data); err != nil {
				return nil, err
			}
			if err = json.Unmarshal(data, &p); err != nil {
				return nil, err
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
	return out, err
}
func (s *ImageProviderStore) Save(ctx context.Context, items []ManagedImageProvider) error {
	if s.Pool != nil {
		tx, err := s.Pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if _, err = tx.Exec(ctx, "DELETE FROM platform_image_providers"); err != nil {
			return err
		}
		for _, p := range items {
			data, err := json.Marshal(p)
			if err != nil {
				return err
			}
			if _, err = tx.Exec(ctx, "INSERT INTO platform_image_providers(id,config) VALUES($1,$2)", p.ID, data); err != nil {
				return err
			}
		}
		return tx.Commit(ctx)
	}
	data, err := json.Marshal(items)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.Path), ".image-providers-*")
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
