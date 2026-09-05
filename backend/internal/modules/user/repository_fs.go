package user

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

func nowUTC() time.Time { return time.Now().UTC() }

// fsRepository 文件回落实现:未配置 DATABASE_URL 时,用户与会话存 dataDir/users.json。
// 数据量小,整文件读写 + 互斥即可。
type fsRepository struct {
	mu   sync.Mutex
	path string
	data fsData
}

type fsData struct {
	Registration registrationSettingsEntity `json:"registration"`
	NextID       int64                      `json:"nextId"`
	Users        []userEntity               `json:"users"`
	Sessions     []sessionEntity            `json:"sessions"`
}

func (r *fsRepository) RegistrationSettings(ctx context.Context) (registrationSettingsEntity, error) {
	if err := ctx.Err(); err != nil {
		return registrationSettingsEntity{}, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.data.Registration, nil
}

func (r *fsRepository) SaveRegistrationSettings(ctx context.Context, enabled bool, inviteHash string) (registrationSettingsEntity, error) {
	if err := ctx.Err(); err != nil {
		return registrationSettingsEntity{}, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	previous := r.data.Registration
	r.data.Registration.InviteEnabled = enabled
	if inviteHash != "" {
		r.data.Registration.InviteHash = inviteHash
	}
	if err := r.save(); err != nil {
		r.data.Registration = previous
		return registrationSettingsEntity{}, fmt.Errorf("save registration file: %w", err)
	}
	return r.data.Registration, nil
}

func newFSRepository(dataDir string) (*fsRepository, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, fmt.Errorf("create user data dir: %w", err)
	}
	r := &fsRepository{path: filepath.Join(dataDir, "users.json"), data: fsData{NextID: 1}}
	raw, err := os.ReadFile(r.path)
	if err != nil {
		if os.IsNotExist(err) {
			return r, nil
		}
		return nil, fmt.Errorf("read users file: %w", err)
	}
	if err := json.Unmarshal(raw, &r.data); err != nil {
		return nil, fmt.Errorf("parse users file: %w", err)
	}
	if r.data.NextID < 1 {
		r.data.NextID = 1
	}
	for i := range r.data.Users {
		if r.data.Users[i].Status == "" {
			r.data.Users[i].Status = "active"
		}
	}
	return r, nil
}

// save 原子落盘:先写临时文件再重命名。调用方须持有 r.mu。
func (r *fsRepository) save() error {
	raw, err := json.MarshalIndent(r.data, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal users: %w", err)
	}
	tmp := r.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return fmt.Errorf("write users tmp: %w", err)
	}
	if err := os.Rename(tmp, r.path); err != nil {
		return fmt.Errorf("rename users file: %w", err)
	}
	return nil
}

func matchAccount(u userEntity, kind, account string) bool {
	if kind == "phone" {
		return u.Phone == account
	}
	return u.Email == account
}

func (r *fsRepository) CreateUser(_ context.Context, u userEntity) (userEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, ex := range r.data.Users {
		if (u.Phone != "" && ex.Phone == u.Phone) || (u.Email != "" && ex.Email == u.Email) {
			return userEntity{}, errRepoConflict
		}
	}
	u.ID = r.data.NextID
	if u.Status == "" {
		u.Status = "active"
	}
	r.data.NextID++
	u.CreatedAt = nowUTC()
	r.data.Users = append(r.data.Users, u)
	if err := r.save(); err != nil {
		return userEntity{}, err
	}
	return u, nil
}

func (r *fsRepository) UserByAccount(_ context.Context, kind, account string) (userEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, u := range r.data.Users {
		if matchAccount(u, kind, account) {
			return u, nil
		}
	}
	return userEntity{}, errRepoNotFound
}

func (r *fsRepository) UserByID(_ context.Context, id int64) (userEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, u := range r.data.Users {
		if u.ID == id {
			return u, nil
		}
	}
	return userEntity{}, errRepoNotFound
}

func (r *fsRepository) UpdatePassword(_ context.Context, id int64, hash string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Users {
		if r.data.Users[i].ID == id {
			r.data.Users[i].PasswordHash = hash
			return r.save()
		}
	}
	return errRepoNotFound
}

func (r *fsRepository) HasAdmin(_ context.Context) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, u := range r.data.Users {
		if u.Role == "admin" && u.Status != "disabled" {
			return true, nil
		}
	}
	return false, nil
}

func (r *fsRepository) FirstAdminID(_ context.Context) (int64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, u := range r.data.Users {
		if u.Role == "admin" && u.Status != "disabled" {
			return u.ID, nil
		}
	}
	return 0, errRepoNotFound
}

func (r *fsRepository) CreateSession(_ context.Context, s sessionEntity) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.data.Sessions = append(r.data.Sessions, s)
	return r.save()
}

func (r *fsRepository) SessionUser(_ context.Context, tokenHash string) (sessionEntity, userEntity, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, s := range r.data.Sessions {
		if s.TokenHash != tokenHash {
			continue
		}
		for _, u := range r.data.Users {
			if u.ID == s.UserID {
				return s, u, nil
			}
		}
		break
	}
	return sessionEntity{}, userEntity{}, errRepoNotFound
}

func (r *fsRepository) DeleteSession(_ context.Context, tokenHash string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	kept := r.data.Sessions[:0]
	for _, s := range r.data.Sessions {
		if s.TokenHash != tokenHash {
			kept = append(kept, s)
		}
	}
	r.data.Sessions = kept
	return r.save()
}

func (r *fsRepository) DeleteUserSessions(_ context.Context, userID int64) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	kept := r.data.Sessions[:0]
	for _, s := range r.data.Sessions {
		if s.UserID != userID {
			kept = append(kept, s)
		}
	}
	r.data.Sessions = kept
	return r.save()
}

func (r *fsRepository) ListUsers(ctx context.Context, query, role, status string, offset, limit int) ([]userEntity, int, error) {
	if err := ctx.Err(); err != nil {
		return nil, 0, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	query = strings.ToLower(strings.TrimSpace(query))
	items := []userEntity{}
	for _, u := range r.data.Users {
		matched := query == "" || strings.Contains(strings.ToLower(u.Nickname), query) ||
			strings.Contains(strings.ToLower(u.Email), query) || strings.Contains(u.Phone, query)
		if matched && (role == "" || u.Role == role) && (status == "" || u.Status == status) {
			items = append(items, u)
		}
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].ID > items[j].ID })
	total := len(items)
	if offset > total {
		offset = total
	}
	end := offset + limit
	if end > total {
		end = total
	}
	return items[offset:end], total, nil
}

func (r *fsRepository) UpdateRoleStatus(ctx context.Context, id int64, role, status string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := range r.data.Users {
		if r.data.Users[i].ID == id {
			r.data.Users[i].Role, r.data.Users[i].Status = role, status
			return r.save()
		}
	}
	return errRepoNotFound
}

func (r *fsRepository) RecentRegistrations(ctx context.Context, since time.Time) ([]registrationEntity, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	items := []registrationEntity{}
	for _, u := range r.data.Users {
		if u.CreatedAt.Before(since) {
			continue
		}
		kind := "email"
		if u.Phone != "" {
			kind = "phone"
		}
		items = append(items, registrationEntity{CreatedAt: u.CreatedAt, Kind: kind})
	}
	return items, nil
}

func (r *fsRepository) UserStats(ctx context.Context) (total, active, disabled, admins int, err error) {
	if err = ctx.Err(); err != nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	total = len(r.data.Users)
	for _, u := range r.data.Users {
		if u.Status == "disabled" {
			disabled++
		} else {
			active++
		}
		if u.Role == "admin" {
			admins++
		}
	}
	return
}
