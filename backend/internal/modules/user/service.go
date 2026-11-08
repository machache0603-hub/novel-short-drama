package user

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"strings"
	"time"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
)

// CodeSender 验证码发送能力(消费者定义接口,由 main.go 注入短信/邮件服务商适配器)。
// 为 nil 时表示没有真实发送通道；仅显式开启开发验证码时才回落模拟模式。
type CodeSender interface {
	Send(ctx context.Context, scene, kind, target, code string) error
}

// Repository 用户与会话的持久化接口,接口定义在使用方,
// 由本模块的 PostgreSQL / 文件实现满足。找不到记录返回 errRepoNotFound,
// 账号唯一冲突返回 errRepoConflict。
type Repository interface {
	RegistrationSettings(ctx context.Context) (registrationSettingsEntity, error)
	SaveRegistrationSettings(ctx context.Context, enabled bool, inviteHash string) (registrationSettingsEntity, error)
	CreateUser(ctx context.Context, u userEntity) (userEntity, error)
	UserByAccount(ctx context.Context, kind, account string) (userEntity, error)
	UserByID(ctx context.Context, id int64) (userEntity, error)
	UpdatePassword(ctx context.Context, id int64, hash string) error
	HasAdmin(ctx context.Context) (bool, error)
	FirstAdminID(ctx context.Context) (int64, error)
	CreateSession(ctx context.Context, s sessionEntity) error
	SessionUser(ctx context.Context, tokenHash string) (sessionEntity, userEntity, error)
	DeleteSession(ctx context.Context, tokenHash string) error
	DeleteUserSessions(ctx context.Context, userID int64) error
	ListUsers(ctx context.Context, query, role, status string, offset, limit int) ([]userEntity, int, error)
	UpdateRoleStatus(ctx context.Context, id int64, role, status string) error
	UserStats(ctx context.Context) (total, active, disabled, admins int, err error)
	RecentRegistrations(ctx context.Context, since time.Time) ([]registrationEntity, error)
}

// Service 用户模块对外能力。ValidateToken 同时满足 middleware.SessionValidator。
type Service interface {
	VerifyLoginChallenge(context.Context, SendCodeReq) error
	CodeChallenge(context.Context, SendCodeReq) (CodeChallengeDTO, error)
	RegistrationOptions(ctx context.Context) (RegistrationOptionsDTO, error)
	RegisterWithInvite(ctx context.Context, req InviteRegisterReq) (AuthResp, error)
	AdminRegistrationSettings(ctx context.Context) (RegistrationSettingsDTO, error)
	AdminUpdateRegistrationSettings(ctx context.Context, req UpdateRegistrationSettingsReq) (RegistrationSettingsDTO, error)
	SendCode(ctx context.Context, req SendCodeReq) (SendCodeResp, error)
	Register(ctx context.Context, req RegisterReq) (AuthResp, error)
	Login(ctx context.Context, req LoginReq) (AuthResp, error)
	ResetPassword(ctx context.Context, req ResetReq) error
	Me(ctx context.Context) (UserDTO, error)
	Logout(ctx context.Context) error
	ValidateToken(ctx context.Context, token string) (ctxutil.User, error)
	DefaultOwnerID(ctx context.Context) (int64, error)
	AdminListUsers(ctx context.Context, query, role, status string, page, pageSize int) (AdminUserPageDTO, error)
	AdminUpdateUser(ctx context.Context, id int64, role, status string) error
	AdminStats(ctx context.Context) (UserStatsDTO, error)
	AdminRegTrend(ctx context.Context, days int) ([]AdminTrendPointDTO, error)
}

const (
	sessionTTL         = 24 * time.Hour
	sessionRememberTTL = 30 * 24 * time.Hour
)

var (
	rePhone = regexp.MustCompile(`^1[3-9]\d{9}$`)
	reEmail = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]{2,}$`)
	reCode  = regexp.MustCompile(`^\d{6}$`)
)

type service struct {
	repo         Repository
	sender       CodeSender // nil 表示未配置真实发送通道
	codes        *codeStore
	codeLimits   *codeLimits
	logger       *slog.Logger
	allowDevCode bool
}

func newService(repo Repository, sender CodeSender, logger *slog.Logger, allowDevCodes ...bool) *service {
	allowDevCode := len(allowDevCodes) > 0 && allowDevCodes[0]
	limits := newCodeLimits()
	limits.logger = logger
	return &service{repo: repo, sender: sender, codes: newCodeStore(), codeLimits: limits, logger: logger, allowDevCode: allowDevCode}
}

/* ---------- 验证码 ---------- */

func (s *service) SendCode(ctx context.Context, req SendCodeReq) (SendCodeResp, error) {
	target := strings.TrimSpace(req.Target)
	kind, err := detectKind(target)
	if err != nil {
		return SendCodeResp{}, err
	}
	if req.Scene != "register" && req.Scene != "reset" && req.Scene != "login" {
		return SendCodeResp{}, ErrBadScene
	}
	if err := s.codeLimits.allow(req, target); err != nil {
		return SendCodeResp{}, err
	}
	eligible := true
	switch req.Scene {
	case "register":
		if _, err := s.repo.UserByAccount(ctx, kind, target); err == nil {
			eligible = false
		} else if !errors.Is(err, errRepoNotFound) {
			return SendCodeResp{}, fmt.Errorf("check account %s: %w", kind, err)
		}
	case "reset":
		if _, err := s.repo.UserByAccount(ctx, kind, target); err != nil {
			if errors.Is(err, errRepoNotFound) {
				eligible = false
			} else {
				return SendCodeResp{}, fmt.Errorf("check account %s: %w", kind, err)
			}
		}
	case "login":
		// 验证码登录允许未注册账号(验证后自动建号),无需存在性检查
	default:
		return SendCodeResp{}, ErrBadScene
	}

	code, err := s.codes.issue(req.Scene, target)
	if err != nil {
		return SendCodeResp{}, err
	}
	generic := SendCodeResp{Message: codeGenericMessage}
	if !eligible {
		return generic, nil
	}
	if s.sender != nil {
		err := s.sender.Send(ctx, req.Scene, kind, target, code)
		if err == nil {
			return generic, nil
		}
		if !errors.Is(err, ErrChannelUnsupported) {
			// Invalidate the code, but keep anti-abuse quotas after delivery failures.
			s.codes.forget(req.Scene, target)
			s.logger.Error("验证码发送失败",
				slog.String("scene", req.Scene), slog.String("kind", kind), slog.Any("err", err))
			if req.Scene == "register" || req.Scene == "reset" {
				return generic, nil
			}
			return SendCodeResp{}, errs.Internal(20011, "验证码发送失败,请稍后再试")
		}
		// 该通道未接入服务商:仅开发模式允许回落模拟验证码
	}
	if !s.allowDevCode {
		s.codes.forget(req.Scene, target)
		if req.Scene == "register" || req.Scene == "reset" {
			return generic, nil
		}
		return SendCodeResp{}, ErrChannelUnavailable
	}
	// 显式开发模式:验证码进日志并随响应返回
	s.logger.Info("验证码(模拟发送)",
		slog.String("scene", req.Scene), slog.String("kind", kind), slog.String("code", code))
	return SendCodeResp{DevCode: code, Message: codeGenericMessage}, nil
}

/* ---------- 注册 / 登录 / 重置 ---------- */

func (s *service) Register(ctx context.Context, req RegisterReq) (AuthResp, error) {
	account := strings.TrimSpace(req.Account)
	kind, err := detectKind(account)
	if err != nil {
		return AuthResp{}, err
	}
	if !validPassword(req.Password) {
		return AuthResp{}, ErrWeakPassword
	}
	code := strings.TrimSpace(req.Code)
	if !reCode.MatchString(code) {
		return AuthResp{}, ErrCodeInvalid
	}
	inviter, err := s.resolveInviter(ctx, req.InviteCode)
	if err != nil {
		return AuthResp{}, err
	}
	if err := s.codes.verify("register", account, code); err != nil {
		return AuthResp{}, err
	}
	hash, err := hashPassword(req.Password)
	if err != nil {
		return AuthResp{}, fmt.Errorf("register: %w", err)
	}
	u, err := s.createUser(ctx, kind, account, hash, "user", inviter)
	if err != nil {
		return AuthResp{}, err
	}
	return s.issueSession(ctx, u, true)
}

func (s *service) Login(ctx context.Context, req LoginReq) (AuthResp, error) {
	account := strings.TrimSpace(req.Account)
	kind, err := detectKind(account)
	if err != nil {
		return AuthResp{}, err
	}
	switch req.Mode {
	case "password":
		u, err := s.repo.UserByAccount(ctx, kind, account)
		if err != nil {
			if errors.Is(err, errRepoNotFound) {
				verifyPassword(dummyPasswordHash, req.Password)
				return AuthResp{}, ErrBadCredentials
			}
			return AuthResp{}, fmt.Errorf("login lookup: %w", err)
		}
		stored := u.PasswordHash
		if stored == "" {
			stored = dummyPasswordHash
		}
		if !verifyPassword(stored, req.Password) || u.PasswordHash == "" {
			return AuthResp{}, ErrBadCredentials
		}
		return s.issueSession(ctx, u, req.Remember)
	case "code":
		code := strings.TrimSpace(req.Code)
		if !reCode.MatchString(code) {
			return AuthResp{}, ErrCodeInvalid
		}
		if err := s.codes.verify("login", account, code); err != nil {
			return AuthResp{}, err
		}
		u, err := s.repo.UserByAccount(ctx, kind, account)
		if errors.Is(err, errRepoNotFound) {
			// 未注册账号验证通过后自动建号(密码留空,可在找回密码中设置)
			u, err = s.createUser(ctx, kind, account, "", "user")
		}
		if err != nil {
			return AuthResp{}, err
		}
		return s.issueSession(ctx, u, req.Remember)
	default:
		return AuthResp{}, ErrBadCredentials
	}
}

func (s *service) ResetPassword(ctx context.Context, req ResetReq) error {
	account := strings.TrimSpace(req.Account)
	kind, err := detectKind(account)
	if err != nil {
		return err
	}
	if !validPassword(req.Password) {
		return ErrWeakPassword
	}
	code := strings.TrimSpace(req.Code)
	if !reCode.MatchString(code) {
		return ErrCodeInvalid
	}
	if err := s.codes.verify("reset", account, code); err != nil {
		return err
	}
	u, err := s.repo.UserByAccount(ctx, kind, account)
	if err != nil {
		if errors.Is(err, errRepoNotFound) {
			return ErrUserNotFound
		}
		return fmt.Errorf("reset lookup: %w", err)
	}
	hash, err := hashPassword(req.Password)
	if err != nil {
		return fmt.Errorf("reset password: %w", err)
	}
	if err := s.repo.UpdatePassword(ctx, u.ID, hash); err != nil {
		return fmt.Errorf("reset password user %d: %w", u.ID, err)
	}
	// 重置成功后旧会话全部失效,需用新密码重新登录
	if err := s.repo.DeleteUserSessions(ctx, u.ID); err != nil {
		return fmt.Errorf("revoke sessions user %d: %w", u.ID, err)
	}
	return nil
}

/* ---------- 会话 ---------- */

func (s *service) Me(ctx context.Context) (UserDTO, error) {
	cu, ok := ctxutil.CurrentUser(ctx)
	if !ok {
		return UserDTO{}, ErrUnauthorized
	}
	u, err := s.repo.UserByID(ctx, cu.ID)
	if err != nil {
		if errors.Is(err, errRepoNotFound) {
			return UserDTO{}, ErrUnauthorized
		}
		return UserDTO{}, fmt.Errorf("me user %d: %w", cu.ID, err)
	}
	return toDTO(u), nil
}

func (s *service) Logout(ctx context.Context) error {
	token := ctxutil.AuthToken(ctx)
	if token == "" {
		return ErrUnauthorized
	}
	if err := s.repo.DeleteSession(ctx, hashToken(token)); err != nil && !errors.Is(err, errRepoNotFound) {
		return fmt.Errorf("logout: %w", err)
	}
	return nil
}

func (s *service) ValidateToken(ctx context.Context, token string) (ctxutil.User, error) {
	return s.validateSessionHash(ctx, hashToken(token))
}

func (s *service) validateSessionHash(ctx context.Context, hash string) (ctxutil.User, error) {
	sess, u, err := s.repo.SessionUser(ctx, hash)
	if err != nil {
		if errors.Is(err, errRepoNotFound) {
			return ctxutil.User{}, ErrUnauthorized
		}
		return ctxutil.User{}, fmt.Errorf("validate token: %w", err)
	}
	if time.Now().After(sess.ExpiresAt) {
		_ = s.repo.DeleteSession(ctx, sess.TokenHash)
		return ctxutil.User{}, ErrUnauthorized
	}
	if u.Status == "disabled" {
		_ = s.repo.DeleteSession(ctx, sess.TokenHash)
		return ctxutil.User{}, ErrUnauthorized
	}
	return ctxutil.User{ID: u.ID, Name: u.Nickname, Role: u.Role}, nil
}

func (s *service) AdminListUsers(ctx context.Context, query, role, status string, page, pageSize int) (AdminUserPageDTO, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.Role != "admin" {
		return AdminUserPageDTO{}, ErrForbidden
	}
	if (role != "" && role != "user" && role != "admin") ||
		(status != "" && status != "active" && status != "disabled") {
		return AdminUserPageDTO{}, ErrInvalidAdminFilter
	}
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}
	items, total, err := s.repo.ListUsers(ctx, strings.TrimSpace(query), role, status, (page-1)*pageSize, pageSize)
	if err != nil {
		return AdminUserPageDTO{}, fmt.Errorf("admin list users: %w", err)
	}
	out := make([]AdminUserDTO, len(items))
	for i, item := range items {
		dto := toDTO(item)
		out[i] = AdminUserDTO{InviteCode: dto.InviteCode, InvitedBy: item.InvitedBy, ID: dto.ID, Phone: dto.Phone, Email: dto.Email, Nickname: dto.Nickname,
			Role: item.Role, Status: item.Status, CreatedAt: dto.CreatedAt}
	}
	return AdminUserPageDTO{List: out, Total: total, Page: page, PageSize: pageSize}, nil
}

func (s *service) AdminUpdateUser(ctx context.Context, id int64, role, status string) error {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.Role != "admin" {
		return ErrForbidden
	}
	if id <= 0 || (role != "user" && role != "admin") || (status != "active" && status != "disabled") {
		return ErrInvalidAdminUpdate
	}
	if id == u.ID && (role != "admin" || status != "active") {
		return ErrSelfProtection
	}
	if err := s.repo.UpdateRoleStatus(ctx, id, role, status); errors.Is(err, errRepoNotFound) {
		return ErrUserNotFound
	} else if err != nil {
		return fmt.Errorf("admin update user %d: %w", id, err)
	}
	if status == "disabled" {
		if err := s.repo.DeleteUserSessions(ctx, id); err != nil {
			return fmt.Errorf("revoke disabled user %d sessions: %w", id, err)
		}
	}
	return nil
}

func (s *service) AdminStats(ctx context.Context) (UserStatsDTO, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.Role != "admin" {
		return UserStatsDTO{}, ErrForbidden
	}
	total, active, disabled, admins, err := s.repo.UserStats(ctx)
	if err != nil {
		return UserStatsDTO{}, fmt.Errorf("user stats: %w", err)
	}
	return UserStatsDTO{Total: total, Active: active, Disabled: disabled, Admins: admins}, nil
}

// AdminRegTrend 近 days 天的注册趋势(按服务器本地时区分日、按注册通道拆分),
// 返回完整连续的日期序列,没有注册的日子计数为零。
func (s *service) AdminRegTrend(ctx context.Context, days int) ([]AdminTrendPointDTO, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok || u.Role != "admin" {
		return nil, ErrForbidden
	}
	if days < 1 || days > 90 {
		days = 14
	}
	now := time.Now()
	start := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).
		AddDate(0, 0, -(days - 1))
	regs, err := s.repo.RecentRegistrations(ctx, start)
	if err != nil {
		return nil, fmt.Errorf("registration trend: %w", err)
	}
	points := make([]AdminTrendPointDTO, days)
	index := make(map[string]int, days)
	for i := range points {
		date := start.AddDate(0, 0, i).Format("2006-01-02")
		points[i].Date = date
		index[date] = i
	}
	for _, reg := range regs {
		i, ok := index[reg.CreatedAt.In(now.Location()).Format("2006-01-02")]
		if !ok {
			continue
		}
		if reg.Kind == "phone" {
			points[i].Phone++
		} else {
			points[i].Email++
		}
	}
	return points, nil
}

// DefaultOwnerID 返回默认管理员 id，供启动期旧数据归属迁移使用。
func (s *service) DefaultOwnerID(ctx context.Context) (int64, error) {
	id, err := s.repo.FirstAdminID(ctx)
	if err != nil {
		return 0, fmt.Errorf("get default owner: %w", err)
	}
	return id, nil
}

func (s *service) issueSession(ctx context.Context, u userEntity, remember bool) (AuthResp, error) {
	if u.Status == "disabled" {
		return AuthResp{}, ErrAccountDisabled
	}
	token, err := newToken()
	if err != nil {
		return AuthResp{}, fmt.Errorf("issue session: %w", err)
	}
	ttl := sessionTTL
	if remember {
		ttl = sessionRememberTTL
	}
	sess := sessionEntity{TokenHash: hashToken(token), UserID: u.ID, ExpiresAt: time.Now().Add(ttl)}
	if err := s.repo.CreateSession(ctx, sess); err != nil {
		return AuthResp{}, fmt.Errorf("issue session user %d: %w", u.ID, err)
	}
	return AuthResp{Token: token, User: toDTO(u)}, nil
}

/* ---------- 内部工具 ---------- */

func (s *service) createUser(ctx context.Context, kind, account, hash, role string, inviter ...int64) (userEntity, error) {
	u := userEntity{Nickname: defaultNickname(kind, account), PasswordHash: hash, Role: role, Status: "active"}
	if len(inviter) > 0 {
		u.InvitedBy = inviter[0]
	}
	if kind == "phone" {
		u.Phone = account
	} else {
		u.Email = account
	}
	created, err := s.repo.CreateUser(ctx, u)
	if err != nil {
		if errors.Is(err, errRepoConflict) {
			return userEntity{}, ErrAccountExists
		}
		return userEntity{}, fmt.Errorf("create user: %w", err)
	}
	return created, nil
}

// ensureAdmin 首次启动且库中没有管理员时,使用显式配置创建管理员账号。
func (s *service) ensureAdmin(ctx context.Context, email, password string) error {
	has, err := s.repo.HasAdmin(ctx)
	if err != nil {
		return fmt.Errorf("check admin: %w", err)
	}
	if has {
		return nil
	}
	email = strings.TrimSpace(email)
	if !reEmail.MatchString(email) || !validPassword(password) {
		return errors.New("首次启动必须配置合法的 ADMIN_INIT_EMAIL 与 8-32 位字母数字 ADMIN_INIT_PASSWORD")
	}
	hash, err := hashPassword(password)
	if err != nil {
		return fmt.Errorf("seed admin: %w", err)
	}
	if _, err := s.repo.CreateUser(ctx, userEntity{
		Email: email, Nickname: "堂主", PasswordHash: hash, Role: "admin", Status: "active",
	}); err != nil && !errors.Is(err, errRepoConflict) {
		return fmt.Errorf("seed admin: %w", err)
	}
	s.logger.Warn("已创建初始管理员账号,请登录管理后台后尽快修改密码",
		slog.String("account", email))
	return nil
}

func detectKind(account string) (string, error) {
	switch {
	case rePhone.MatchString(account):
		return "phone", nil
	case reEmail.MatchString(account):
		return "email", nil
	default:
		return "", ErrBadAccount
	}
}

// validPassword 8–32 位且同时包含字母和数字(按字节长度限制,与前端校验一致)。
func validPassword(pw string) bool {
	if len(pw) < 8 || len(pw) > 32 {
		return false
	}
	var hasLetter, hasDigit bool
	for _, r := range pw {
		switch {
		case r >= '0' && r <= '9':
			hasDigit = true
		case (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z'):
			hasLetter = true
		}
	}
	return hasLetter && hasDigit
}

func defaultNickname(kind, account string) string {
	if kind == "phone" && len(account) >= 4 {
		return "书友" + account[len(account)-4:]
	}
	if local, _, ok := strings.Cut(account, "@"); ok && local != "" {
		return local
	}
	return "执笔人"
}

func toDTO(u userEntity) UserDTO {
	return UserDTO{
		InviteCode: referralCode(u.ID),
		ID:         u.ID,
		Phone:      maskPhone(u.Phone),
		Email:      u.Email,
		Nickname:   u.Nickname,
		Role:       u.Role,
		CreatedAt:  u.CreatedAt.Format(time.RFC3339),
	}
}

func maskPhone(phone string) string {
	if len(phone) != 11 {
		return phone
	}
	return phone[:3] + "****" + phone[7:]
}

func newToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
