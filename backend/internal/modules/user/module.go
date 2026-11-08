// Package user 用户模块:手机号 / 邮箱注册、密码 / 验证码登录、找回密码、会话管理。
// 验证码仅在显式开发模式下允许模拟返回。
// 持久化:配置 DATABASE_URL 时存 PostgreSQL(users / user_sessions 表),
// 留空回落 JSON 文件(USER_DATA 目录)。错误码 2xxxx。
package user

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"backend/internal/pkg/ctxutil"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Module 模块门面,模块对外的唯一入口。
type Module struct {
	svc *service
	h   *handler
}

// New 组装 user 模块。dataDir 为文件回落目录(pool 为 nil 时启用);
// sender 为验证码发送服务商适配器；allowDevCode 仅供本地联调。
// 首次启动且库中没有管理员时使用 adminEmail/adminPassword 创建管理员。
func New(dataDir string, pool *pgxpool.Pool, sender CodeSender, logger *slog.Logger, allowDevCode, cookieSecure bool, adminEmail, adminPassword string) (*Module, error) {
	var repo Repository
	if pool != nil {
		repo = newPGRepository(pool)
	} else {
		fsRepo, err := newFSRepository(dataDir)
		if err != nil {
			return nil, fmt.Errorf("init user module: %w", err)
		}
		repo = fsRepo
	}
	svc := newService(repo, sender, logger, allowDevCode)
	if err := svc.ensureAdmin(context.Background(), adminEmail, adminPassword); err != nil {
		return nil, fmt.Errorf("init user module: %w", err)
	}
	return &Module{svc: svc, h: &handler{
		svc: svc, cookieSecure: cookieSecure, loginLimits: newLoginLimiter(), inviteLimits: newLoginLimiter(),
	}}, nil
}

// Service 暴露给其他模块与鉴权中间件的能力入口。
func (m *Module) Service() Service { return m.svc }

// ValidateSessionHash lets short-lived read-only grants follow parent logout,
// expiry, suspension and role changes without retaining the session secret.
func (m *Module) ValidateSessionHash(ctx context.Context, hash string) (ctxutil.User, error) {
	return m.svc.validateSessionHash(ctx, hash)
}

// RegisterRoutes 注册本模块全部路由。
func (m *Module) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/users/registration-options", m.h.registrationOptions)
	mux.HandleFunc("POST /api/users/code", m.h.sendCode)
	mux.HandleFunc("POST /api/users/code-challenge", m.h.codeChallenge)
	mux.HandleFunc("POST /api/users/login-challenge", m.h.codeChallenge)
	mux.HandleFunc("POST /api/admin/login-challenge", m.h.codeChallenge)
	mux.HandleFunc("POST /api/users/register", m.h.register)
	mux.HandleFunc("POST /api/users/login", m.h.login)
	mux.HandleFunc("POST /api/admin/login", m.h.login)
	mux.HandleFunc("GET /api/admin/me", m.h.adminMe)
	mux.HandleFunc("POST /api/admin/logout", m.h.logout)
	mux.HandleFunc("POST /api/users/password/reset", m.h.resetPassword)
	mux.HandleFunc("GET /api/users/me", m.h.me)
	mux.HandleFunc("POST /api/users/logout", m.h.logout)
}

// RequireExistingUser is used by account services at the composition boundary.
func (m *Module) RequireExistingUser(ctx context.Context, id int64) error {
	if _, err := m.svc.repo.UserByID(ctx, id); err != nil {
		if errors.Is(err, errRepoNotFound) {
			return ErrUserNotFound
		}
		return err
	}
	return nil
}

// ActiveAPIUser resolves a key's owner on every API request, including account suspension.
// API keys authenticate only through their own module; they never create a browser session.
func (m *Module) ActiveAPIUser(ctx context.Context, id int64) (ctxutil.User, error) {
	if id <= 0 {
		return ctxutil.User{}, ErrUnauthorized
	}
	u, err := m.svc.repo.UserByID(ctx, id)
	if err != nil {
		if errors.Is(err, errRepoNotFound) {
			return ctxutil.User{}, ErrUnauthorized
		}
		return ctxutil.User{}, err
	}
	if u.Status == "disabled" {
		return ctxutil.User{}, ErrUnauthorized
	}
	return ctxutil.User{ID: u.ID, Name: u.Nickname, Role: u.Role}, nil
}
