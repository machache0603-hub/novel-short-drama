package repository

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"
)

// templateStore 任务模板(节点库条目)的存储接口;文件与 PostgreSQL 两种实现。
type templateStore interface {
	List(ownerIDs ...int64) ([]TemplateDTO, error)
	Create(req TemplateReq, ownerIDs ...int64) (TemplateDTO, error)
	Delete(id string, ownerIDs ...int64) error
}

// normalizeTemplate 校验并整理模板请求,两种实现共用。
func normalizeTemplate(req TemplateReq) (TemplateDTO, error) {
	title, instr := strings.TrimSpace(req.Title), strings.TrimSpace(req.Instr)
	if title == "" || instr == "" {
		return TemplateDTO{}, ErrInvalidTemplate
	}
	icon := strings.TrimSpace(req.Icon)
	if icon == "" {
		icon = "custom"
	}
	return TemplateDTO{
		ID: "t_" + randHex(4), Title: title, Icon: icon,
		Model: strings.TrimSpace(req.Model), Instructions: strings.TrimSpace(req.Instructions), Instr: instr,
	}, nil
}

/* ---------- 文件实现:dataDir/templates.json ---------- */

type fileTemplateStore struct {
	mu            sync.Mutex
	path          string
	legacyOwnerID int64
	items         []storedTemplate
}

type storedTemplate struct {
	OwnerID int64 `json:"ownerId"`
	TemplateDTO
}

func newFileTemplateStore(dataDir string, ownerIDs ...int64) (*fileTemplateStore, error) {
	ownerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		ownerID = ownerIDs[0]
	}
	s := &fileTemplateStore{path: filepath.Join(dataDir, "templates.json"), legacyOwnerID: ownerID, items: []storedTemplate{}}
	data, err := os.ReadFile(s.path)
	if err != nil {
		if os.IsNotExist(err) {
			return s, nil
		}
		return nil, fmt.Errorf("read templates: %w", err)
	}
	if err := json.Unmarshal(data, &s.items); err != nil {
		return nil, fmt.Errorf("parse templates: %w", err)
	}
	for i := range s.items {
		if s.items[i].OwnerID == 0 {
			s.items[i].OwnerID = ownerID
		}
	}
	return s, nil
}

func (s *fileTemplateStore) persistLocked() error {
	data, err := json.MarshalIndent(s.items, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal templates: %w", err)
	}
	if err := os.WriteFile(s.path, data, 0o600); err != nil {
		return fmt.Errorf("write templates: %w", err)
	}
	return nil
}

func (s *fileTemplateStore) List(ownerIDs ...int64) ([]TemplateDTO, error) {
	ownerID := modelOwner(ownerIDs)
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []TemplateDTO{}
	for _, item := range s.items {
		if item.OwnerID == ownerID {
			out = append(out, item.TemplateDTO)
		}
	}
	return out, nil
}

func (s *fileTemplateStore) Create(req TemplateReq, ownerIDs ...int64) (TemplateDTO, error) {
	ownerID := modelOwner(ownerIDs)
	t, err := normalizeTemplate(req)
	if err != nil {
		return TemplateDTO{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.items = append(s.items, storedTemplate{OwnerID: ownerID, TemplateDTO: t})
	if err := s.persistLocked(); err != nil {
		return TemplateDTO{}, err
	}
	return t, nil
}

func (s *fileTemplateStore) Delete(id string, ownerIDs ...int64) error {
	ownerID := modelOwner(ownerIDs)
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.items {
		if s.items[i].OwnerID == ownerID && s.items[i].ID == id {
			s.items = append(s.items[:i], s.items[i+1:]...)
			return s.persistLocked()
		}
	}
	return ErrTemplateNotFound
}

/* ---------- PostgreSQL 实现:workflow_templates 表 ---------- */

type pgTemplateStore struct {
	pool          *pgxpool.Pool
	legacyOwnerID int64
}

func newPGTemplateStore(pool *pgxpool.Pool, ownerIDs ...int64) *pgTemplateStore {
	ownerID := int64(1)
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		ownerID = ownerIDs[0]
	}
	return &pgTemplateStore{pool: pool, legacyOwnerID: ownerID}
}

func (s *pgTemplateStore) List(ownerIDs ...int64) ([]TemplateDTO, error) {
	ownerID := modelOwner(ownerIDs)
	rows, err := s.pool.Query(context.Background(),
		`SELECT tpl_id, title, icon, model, instructions, instr FROM workflow_templates WHERE user_id = $1 ORDER BY id`, ownerID)
	if err != nil {
		return nil, fmt.Errorf("list templates: %w", err)
	}
	defer rows.Close()
	items := []TemplateDTO{}
	for rows.Next() {
		var t TemplateDTO
		if err := rows.Scan(&t.ID, &t.Title, &t.Icon, &t.Model, &t.Instructions, &t.Instr); err != nil {
			return nil, fmt.Errorf("scan template: %w", err)
		}
		items = append(items, t)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list templates: %w", err)
	}
	return items, nil
}

func (s *pgTemplateStore) Create(req TemplateReq, ownerIDs ...int64) (TemplateDTO, error) {
	ownerID := modelOwner(ownerIDs)
	t, err := normalizeTemplate(req)
	if err != nil {
		return TemplateDTO{}, err
	}
	if err := s.insert(ownerID, t); err != nil {
		return TemplateDTO{}, err
	}
	return t, nil
}

func (s *pgTemplateStore) insert(ownerID int64, t TemplateDTO) error {
	_, err := s.pool.Exec(context.Background(),
		`INSERT INTO workflow_templates (user_id, tpl_id, title, icon, model, instructions, instr)
			 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		ownerID, t.ID, t.Title, t.Icon, t.Model, t.Instructions, t.Instr)
	if err != nil {
		return fmt.Errorf("insert template %s: %w", t.ID, err)
	}
	return nil
}

func (s *pgTemplateStore) Delete(id string, ownerIDs ...int64) error {
	ownerID := modelOwner(ownerIDs)
	tag, err := s.pool.Exec(context.Background(),
		`DELETE FROM workflow_templates WHERE user_id = $1 AND tpl_id = $2`, ownerID, id)
	if err != nil {
		return fmt.Errorf("delete template %s: %w", id, err)
	}
	if tag.RowsAffected() == 0 {
		return ErrTemplateNotFound
	}
	return nil
}

var (
	_ templateStore = (*fileTemplateStore)(nil)
	_ templateStore = (*pgTemplateStore)(nil)
)
