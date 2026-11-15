package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5"

	"github.com/jackc/pgx/v5/pgxpool"
)

type ImageDeliveryStore struct {
	mu   sync.Mutex
	root string
	pool *pgxpool.Pool
}

var imageDeliveryID = regexp.MustCompile(`^img_[a-zA-Z0-9_-]{1,100}$`)

func NewImageDeliveryStore(ctx context.Context, root string, pool *pgxpool.Pool) (*ImageDeliveryStore, error) {
	s := &ImageDeliveryStore{root: root, pool: pool}
	if pool != nil {
		_, err := pool.Exec(ctx, `CREATE TABLE IF NOT EXISTS workflow_image_deliveries(id TEXT PRIMARY KEY, data JSONB NOT NULL)`)
		return s, err
	}
	return s, os.MkdirAll(root, 0700)
}

// Get 只读取一条成品取回记录，用于按原任务编号核对状态；不加载其他记录。
func (s *ImageDeliveryStore) Get(ctx context.Context, id string) (domain.ImageDelivery, error) {
	if !imageDeliveryID.MatchString(id) {
		return domain.ImageDelivery{}, fmt.Errorf("invalid image delivery id")
	}
	var data []byte
	var err error
	if s.pool != nil {
		err = s.pool.QueryRow(ctx, `SELECT data FROM workflow_image_deliveries WHERE id=$1`, id).Scan(&data)
		if errors.Is(err, pgx.ErrNoRows) {
			err = os.ErrNotExist
		}
	} else {
		s.mu.Lock()
		data, err = os.ReadFile(filepath.Join(s.root, id+".json"))
		s.mu.Unlock()
	}
	if err != nil {
		return domain.ImageDelivery{}, err
	}
	var r domain.ImageDelivery
	if err = json.Unmarshal(data, &r); err == nil && r.ID != id {
		err = fmt.Errorf("image delivery identity mismatch")
	}
	return r, err
}

func (s *ImageDeliveryStore) Save(ctx context.Context, r domain.ImageDelivery) error {
	if !imageDeliveryID.MatchString(r.ID) || r.OwnerID <= 0 {
		return fmt.Errorf("invalid image delivery")
	}
	data, err := json.Marshal(r)
	if err != nil {
		return err
	}
	if s.pool != nil {
		_, err = s.pool.Exec(ctx, `INSERT INTO workflow_image_deliveries(id,data) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data`, r.ID, data)
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err = ctx.Err(); err != nil {
		return err
	}
	f, err := os.CreateTemp(s.root, ".delivery-*")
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
	return os.Rename(f.Name(), filepath.Join(s.root, r.ID+".json"))
}

func (s *ImageDeliveryStore) List(ctx context.Context) ([]domain.ImageDelivery, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []domain.ImageDelivery{}
	if s.pool != nil {
		rows, err := s.pool.Query(ctx, `SELECT data FROM workflow_image_deliveries ORDER BY id`)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var data []byte
			var r domain.ImageDelivery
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
		var r domain.ImageDelivery
		if err = json.Unmarshal(data, &r); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, nil
}

func (s *ImageDeliveryStore) Delete(ctx context.Context, id string) error {
	if !imageDeliveryID.MatchString(id) {
		return fmt.Errorf("invalid image delivery id")
	}
	if s.pool != nil {
		_, err := s.pool.Exec(ctx, `DELETE FROM workflow_image_deliveries WHERE id=$1`, id)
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
