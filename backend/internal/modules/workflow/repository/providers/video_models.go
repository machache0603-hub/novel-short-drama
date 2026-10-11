package providers

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	"github.com/jackc/pgx/v5/pgxpool"
)

// UserVideoModel is the persisted user-owned video provider model.
// The API layer is responsible for masking Key before returning it.
type UserVideoModel struct {
	ID       string `json:"id"`
	OwnerID  int64  `json:"ownerId"`
	Name     string `json:"name"`
	Protocol string `json:"protocol"`
	Base     string `json:"base"`
	Model    string `json:"model"`
	Key      string `json:"key"`
}

// UserVideoModelStore persists user-owned video models.
type UserVideoModelStore interface {
	Load() ([]UserVideoModel, error)
	Save(ownerID int64, users []UserVideoModel) error
}

// FileUserVideoModelStore stores video-models.json with restrictive permissions.
type FileUserVideoModelStore struct {
	Path string
}

func NewFileUserVideoModelStore(dataDir string) *FileUserVideoModelStore {
	return &FileUserVideoModelStore{Path: filepath.Join(dataDir, "video-models.json")}
}

func (s *FileUserVideoModelStore) Load() ([]UserVideoModel, error) {
	data, err := os.ReadFile(s.Path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, fmt.Errorf("read video models config: %w", err)
	}
	var users []UserVideoModel
	if err := json.Unmarshal(data, &users); err != nil {
		return nil, fmt.Errorf("parse video models config: %w", err)
	}
	return users, nil
}

func (s *FileUserVideoModelStore) Save(_ int64, users []UserVideoModel) error {
	data, err := json.MarshalIndent(users, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal video models config: %w", err)
	}
	if err := os.WriteFile(s.Path, data, 0o600); err != nil {
		return fmt.Errorf("write video models config: %w", err)
	}
	return nil
}

// PGUserVideoModelStore stores all user-owned models in user_video_models.
type PGUserVideoModelStore struct {
	Pool *pgxpool.Pool
}

func NewPGUserVideoModelStore(pool *pgxpool.Pool) *PGUserVideoModelStore {
	return &PGUserVideoModelStore{Pool: pool}
}

func (s *PGUserVideoModelStore) Load() ([]UserVideoModel, error) {
	rows, err := s.Pool.Query(context.Background(),
		`SELECT user_id, model_id, name, protocol, base, model, api_key FROM user_video_models ORDER BY id`)
	if err != nil {
		return nil, fmt.Errorf("list user video models: %w", err)
	}
	defer rows.Close()
	var users []UserVideoModel
	for rows.Next() {
		var u UserVideoModel
		if err := rows.Scan(&u.OwnerID, &u.ID, &u.Name, &u.Protocol, &u.Base, &u.Model, &u.Key); err != nil {
			return nil, fmt.Errorf("scan user video model: %w", err)
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list user video models: %w", err)
	}
	return users, nil
}

func (s *PGUserVideoModelStore) Save(ownerID int64, users []UserVideoModel) error {
	ctx := context.Background()
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("save user video models: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `DELETE FROM user_video_models WHERE user_id = $1`, ownerID); err != nil {
		return fmt.Errorf("save user video models: %w", err)
	}
	for _, u := range users {
		if u.OwnerID != ownerID {
			continue
		}
		if _, err := tx.Exec(ctx,
			`INSERT INTO user_video_models (user_id, model_id, name, protocol, base, model, api_key) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
			u.OwnerID, u.ID, u.Name, u.Protocol, u.Base, u.Model, u.Key); err != nil {
			return fmt.Errorf("save user video model %s: %w", u.ID, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("save user video models: %w", err)
	}
	return nil
}
