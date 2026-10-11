package user

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// pgRepository PostgreSQL 实现(users / user_sessions 表)。
type pgRepository struct {
	pool *pgxpool.Pool
}

func newPGRepository(pool *pgxpool.Pool) *pgRepository {
	return &pgRepository{pool: pool}
}

const userCols = `id, COALESCE(phone, ''), COALESCE(email, ''), nickname, password_hash, role, status, created_at, COALESCE(invited_by, 0)`

func scanUser(row pgx.Row) (userEntity, error) {
	var u userEntity
	err := row.Scan(&u.ID, &u.Phone, &u.Email, &u.Nickname, &u.PasswordHash, &u.Role, &u.Status, &u.CreatedAt, &u.InvitedBy)
	return u, err
}

func (r *pgRepository) CreateUser(ctx context.Context, u userEntity) (userEntity, error) {
	row := r.pool.QueryRow(ctx, `
		INSERT INTO users (phone, email, nickname, password_hash, role, status, invited_by)
		VALUES (NULLIF($1, ''), NULLIF($2, ''), $3, $4, $5, $6, NULLIF($7, 0))
		RETURNING `+userCols,
		u.Phone, u.Email, u.Nickname, u.PasswordHash, u.Role, u.Status, u.InvitedBy)
	created, err := scanUser(row)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" { // unique_violation
			return userEntity{}, errRepoConflict
		}
		return userEntity{}, fmt.Errorf("insert user: %w", err)
	}
	return created, nil
}

func (r *pgRepository) UserByAccount(ctx context.Context, kind, account string) (userEntity, error) {
	col := "email"
	if kind == "phone" {
		col = "phone"
	}
	u, err := scanUser(r.pool.QueryRow(ctx,
		`SELECT `+userCols+` FROM users WHERE `+col+` = $1`, account))
	if errors.Is(err, pgx.ErrNoRows) {
		return userEntity{}, errRepoNotFound
	}
	if err != nil {
		return userEntity{}, fmt.Errorf("query user by %s: %w", kind, err)
	}
	return u, nil
}

func (r *pgRepository) UserByID(ctx context.Context, id int64) (userEntity, error) {
	u, err := scanUser(r.pool.QueryRow(ctx,
		`SELECT `+userCols+` FROM users WHERE id = $1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return userEntity{}, errRepoNotFound
	}
	if err != nil {
		return userEntity{}, fmt.Errorf("query user %d: %w", id, err)
	}
	return u, nil
}

func (r *pgRepository) UpdatePassword(ctx context.Context, id int64, hash string) error {
	tag, err := r.pool.Exec(ctx,
		`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, id, hash)
	if err != nil {
		return fmt.Errorf("update password: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return errRepoNotFound
	}
	return nil
}

func (r *pgRepository) HasAdmin(ctx context.Context) (bool, error) {
	var has bool
	if err := r.pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM users WHERE role = 'admin' AND status = 'active')`).Scan(&has); err != nil {
		return false, fmt.Errorf("check admin exists: %w", err)
	}
	return has, nil
}

func (r *pgRepository) FirstAdminID(ctx context.Context) (int64, error) {
	var id int64
	err := r.pool.QueryRow(ctx, `SELECT id FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id LIMIT 1`).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, errRepoNotFound
	}
	if err != nil {
		return 0, fmt.Errorf("query first admin: %w", err)
	}
	return id, nil
}

func (r *pgRepository) CreateSession(ctx context.Context, s sessionEntity) error {
	if _, err := r.pool.Exec(ctx, `
		INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
		s.TokenHash, s.UserID, s.ExpiresAt); err != nil {
		return fmt.Errorf("insert session: %w", err)
	}
	return nil
}

func (r *pgRepository) SessionUser(ctx context.Context, tokenHash string) (sessionEntity, userEntity, error) {
	var s sessionEntity
	var u userEntity
	err := r.pool.QueryRow(ctx, `
		SELECT s.token_hash, s.user_id, s.expires_at,
		       u.id, COALESCE(u.phone, ''), COALESCE(u.email, ''), u.nickname, u.password_hash, u.role, u.status, u.created_at, COALESCE(u.invited_by, 0)
		FROM user_sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1`, tokenHash).
		Scan(&s.TokenHash, &s.UserID, &s.ExpiresAt,
			&u.ID, &u.Phone, &u.Email, &u.Nickname, &u.PasswordHash, &u.Role, &u.Status, &u.CreatedAt, &u.InvitedBy)
	if errors.Is(err, pgx.ErrNoRows) {
		return sessionEntity{}, userEntity{}, errRepoNotFound
	}
	if err != nil {
		return sessionEntity{}, userEntity{}, fmt.Errorf("query session: %w", err)
	}
	return s, u, nil
}

func (r *pgRepository) DeleteSession(ctx context.Context, tokenHash string) error {
	if _, err := r.pool.Exec(ctx,
		`DELETE FROM user_sessions WHERE token_hash = $1`, tokenHash); err != nil {
		return fmt.Errorf("delete session: %w", err)
	}
	return nil
}

func (r *pgRepository) DeleteUserSessions(ctx context.Context, userID int64) error {
	if _, err := r.pool.Exec(ctx,
		`DELETE FROM user_sessions WHERE user_id = $1`, userID); err != nil {
		return fmt.Errorf("delete sessions of user %d: %w", userID, err)
	}
	return nil
}

const listUsersWhere = `($1='' OR nickname ILIKE '%'||$1||'%' OR email ILIKE '%'||$1||'%' OR phone LIKE '%'||$1||'%')
	AND ($2='' OR role = $2) AND ($3='' OR status = $3)`

func (r *pgRepository) ListUsers(ctx context.Context, query, role, status string, offset, limit int) ([]userEntity, int, error) {
	var total int
	if err := r.pool.QueryRow(ctx,
		`SELECT count(*) FROM users WHERE `+listUsersWhere, query, role, status).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count users: %w", err)
	}
	rows, err := r.pool.Query(ctx, `SELECT `+userCols+` FROM users
		WHERE `+listUsersWhere+`
		ORDER BY id DESC LIMIT $4 OFFSET $5`, query, role, status, limit, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("list users: %w", err)
	}
	defer rows.Close()
	items := []userEntity{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, 0, fmt.Errorf("scan user: %w", err)
		}
		items = append(items, u)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("list users: %w", err)
	}
	return items, total, nil
}

func (r *pgRepository) UpdateRoleStatus(ctx context.Context, id int64, role, status string) error {
	tag, err := r.pool.Exec(ctx, `UPDATE users SET role=$2,status=$3,updated_at=now() WHERE id=$1`, id, role, status)
	if err != nil {
		return fmt.Errorf("update user role/status: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return errRepoNotFound
	}
	return nil
}

func (r *pgRepository) RecentRegistrations(ctx context.Context, since time.Time) ([]registrationEntity, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT created_at, CASE WHEN COALESCE(phone, '') <> '' THEN 'phone' ELSE 'email' END
		FROM users WHERE created_at >= $1 ORDER BY created_at`, since)
	if err != nil {
		return nil, fmt.Errorf("query recent registrations: %w", err)
	}
	defer rows.Close()
	items := []registrationEntity{}
	for rows.Next() {
		var reg registrationEntity
		if err := rows.Scan(&reg.CreatedAt, &reg.Kind); err != nil {
			return nil, fmt.Errorf("scan registration: %w", err)
		}
		items = append(items, reg)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("query recent registrations: %w", err)
	}
	return items, nil
}

func (r *pgRepository) UserStats(ctx context.Context) (total, active, disabled, admins int, err error) {
	err = r.pool.QueryRow(ctx, `SELECT count(*)::int,
		count(*) FILTER (WHERE status='active')::int,
		count(*) FILTER (WHERE status='disabled')::int,
		count(*) FILTER (WHERE role='admin')::int FROM users`).Scan(&total, &active, &disabled, &admins)
	if err != nil {
		err = fmt.Errorf("query user stats: %w", err)
	}
	return
}
