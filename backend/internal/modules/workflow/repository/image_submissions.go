package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5"

	"github.com/jackc/pgx/v5/pgxpool"
)

// ImageSubmissionStore persists secrets and original reference bytes only in
// the server's private data directory (0600 files / 0700 directory).
type ImageSubmissionStore struct {
	mu   sync.Mutex
	root string
	pool *pgxpool.Pool
}

// Get reads one private checkpoint without loading unrelated prompts or credentials.
func (s *ImageSubmissionStore) Get(ctx context.Context, id string) (domain.ImageSubmission, error) {
	if !imageDeliveryID.MatchString(id) {
		return domain.ImageSubmission{}, fmt.Errorf("invalid image submission id")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var data []byte
	var err error
	if s.pool != nil {
		err = s.pool.QueryRow(ctx, `SELECT data FROM workflow_image_submissions WHERE id=$1`, id).Scan(&data)
		if err == pgx.ErrNoRows {
			err = os.ErrNotExist
		}
	} else {
		data, err = os.ReadFile(filepath.Join(s.root, id+".json"))
	}
	if err != nil {
		return domain.ImageSubmission{}, err
	}
	var r domain.ImageSubmission
	err = json.Unmarshal(data, &r)
	if err == nil && r.Delivery.ID != id {
		err = fmt.Errorf("image submission identity mismatch")
	}
	return r, err
}

func NewImageSubmissionStore(ctx context.Context, root string, pool *pgxpool.Pool) (*ImageSubmissionStore, error) {
	s := &ImageSubmissionStore{root: root, pool: pool}
	if pool != nil {
		_, err := pool.Exec(ctx, `CREATE TABLE IF NOT EXISTS workflow_image_submissions(id TEXT PRIMARY KEY, data JSONB NOT NULL)`)
		return s, err
	}
	return s, os.MkdirAll(root, 0700)
}

func (s *ImageSubmissionStore) Save(ctx context.Context, r domain.ImageSubmission) error {
	if !imageDeliveryID.MatchString(r.Delivery.ID) || r.Delivery.OwnerID <= 0 || r.Submission.Base == "" || r.Submission.Credential == "" || r.Submission.IdempotencyKey == "" || !json.Valid(r.Submission.Body) {
		return fmt.Errorf("invalid image submission")
	}
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if s.pool != nil {
		_, err = s.pool.Exec(ctx, `INSERT INTO workflow_image_submissions(id,data) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data`, r.Delivery.ID, data)
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err = ctx.Err(); err != nil {
		return err
	}
	f, err := os.CreateTemp(s.root, ".submission-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), filepath.Join(s.root, r.Delivery.ID+".json"))
}

func (s *ImageSubmissionStore) List(ctx context.Context) ([]domain.ImageSubmission, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []domain.ImageSubmission{}
	if s.pool != nil {
		rows, err := s.pool.Query(ctx, `SELECT data FROM workflow_image_submissions ORDER BY id`)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var data []byte
			var r domain.ImageSubmission
			if err = rows.Scan(&data); err != nil {
				return nil, err
			}
			if err = json.Unmarshal(data, &r); err != nil {
				return nil, err
			}
			out = append(out, r)
		}
		return out, rows.Err()
	}
	files, err := os.ReadDir(s.root)
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		id := strings.TrimSuffix(f.Name(), ".json")
		if f.IsDir() || !imageDeliveryID.MatchString(id) || !strings.HasSuffix(f.Name(), ".json") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(s.root, f.Name()))
		if err != nil {
			return nil, err
		}
		var r domain.ImageSubmission
		if err = json.Unmarshal(data, &r); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, nil
}

func (s *ImageSubmissionStore) Delete(ctx context.Context, id string) error {
	if !imageDeliveryID.MatchString(id) {
		return fmt.Errorf("invalid image submission id")
	}
	if s.pool != nil {
		_, err := s.pool.Exec(ctx, `DELETE FROM workflow_image_submissions WHERE id=$1`, id)
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	err := os.Remove(filepath.Join(s.root, id+".json"))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}
