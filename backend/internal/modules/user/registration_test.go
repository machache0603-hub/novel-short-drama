package user

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func inviteAdminContext() context.Context {
	return ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
}

func TestInviteRegistrationLifecycle(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()
	adminCtx := inviteAdminContext()
	req := InviteRegisterReq{Phone: "13800001234", Password: "Writer123", InviteCode: "Invite_123"}
	options, err := svc.RegistrationOptions(ctx)
	if err != nil || options.InviteEnabled {
		t.Fatalf("默认必须关闭: %+v %v", options, err)
	}
	if _, err := svc.RegisterWithInvite(ctx, req); !errors.Is(err, ErrInviteDisabled) {
		t.Fatalf("关闭时注册: %v", err)
	}
	if _, err := svc.AdminUpdateRegistrationSettings(adminCtx, UpdateRegistrationSettingsReq{InviteEnabled: true}); !errors.Is(err, ErrInviteSettings) {
		t.Fatalf("未设置邀请码不得开启: %v", err)
	}
	settings, err := svc.AdminUpdateRegistrationSettings(adminCtx, UpdateRegistrationSettingsReq{InviteEnabled: true, InviteCode: req.InviteCode})
	if err != nil || !settings.InviteEnabled || !settings.HasInviteCode {
		t.Fatalf("开启失败: %+v %v", settings, err)
	}

	cases := []struct {
		name, phone, password, code string
		want                        error
	}{
		{"缺少邀请码", req.Phone, req.Password, "", ErrInviteInvalid},
		{"错误邀请码", req.Phone, req.Password, "Wrong_123", ErrInviteInvalid},
		{"大小写不同", req.Phone, req.Password, "invite_123", ErrInviteInvalid},
		{"邮箱不可注册", "writer@example.com", req.Password, req.InviteCode, ErrInvitePhone},
		{"非法手机号", "12345", req.Password, req.InviteCode, ErrInvitePhone},
		{"弱密码", req.Phone, "short", req.InviteCode, ErrWeakPassword},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := svc.RegisterWithInvite(ctx, InviteRegisterReq{Phone: tc.phone, Password: tc.password, InviteCode: tc.code})
			if !errors.Is(err, tc.want) {
				t.Fatalf("err=%v want=%v", err, tc.want)
			}
		})
	}
	if _, err := svc.repo.UserByAccount(ctx, "phone", req.Phone); !errors.Is(err, errRepoNotFound) {
		t.Fatal("失败注册不应创建账号")
	}
	resp, err := svc.RegisterWithInvite(ctx, req)
	if err != nil || resp.Token == "" || resp.User.Role != "user" || resp.User.Phone != "138****1234" {
		t.Fatalf("注册结果异常: %+v %v", resp.User, err)
	}
	if user, err := svc.ValidateToken(ctx, resp.Token); err != nil || user.ID != resp.User.ID {
		t.Fatalf("注册后会话不可用: %v", err)
	}
	if _, err := svc.Login(ctx, LoginReq{Mode: "password", Account: req.Phone, Password: req.Password}); err != nil {
		t.Fatalf("密码登录失败: %v", err)
	}
	if _, err := svc.RegisterWithInvite(ctx, req); !errors.Is(err, ErrAccountExists) {
		t.Fatalf("应拒绝重复账号: %v", err)
	}
	req.Phone = "13900001234"
	if _, err := svc.RegisterWithInvite(ctx, req); err != nil {
		t.Fatalf("邀请码应允许多人使用: %v", err)
	}
	if _, err := svc.AdminUpdateRegistrationSettings(adminCtx, UpdateRegistrationSettingsReq{}); err != nil {
		t.Fatal(err)
	}
	req.Phone = "13700001234"
	if _, err := svc.RegisterWithInvite(ctx, req); !errors.Is(err, ErrInviteDisabled) {
		t.Fatalf("关闭必须立即拒绝: %v", err)
	}
	if _, err := svc.ValidateToken(ctx, resp.Token); err != nil {
		t.Fatalf("关闭注册不应影响已有会话: %v", err)
	}
	if _, err := svc.AdminUpdateRegistrationSettings(adminCtx, UpdateRegistrationSettingsReq{InviteEnabled: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RegisterWithInvite(ctx, req); err != nil {
		t.Fatalf("重新开启应保留邀请码: %v", err)
	}
	if _, err := svc.AdminUpdateRegistrationSettings(adminCtx, UpdateRegistrationSettingsReq{InviteEnabled: true, InviteCode: "Replaced_456"}); err != nil {
		t.Fatal(err)
	}
	req.Phone = "13600001234"
	if _, err := svc.RegisterWithInvite(ctx, req); !errors.Is(err, ErrInviteInvalid) {
		t.Fatalf("旧邀请码必须失效: %v", err)
	}
	req.InviteCode = " Replaced_456 "
	if _, err := svc.RegisterWithInvite(ctx, req); err != nil {
		t.Fatalf("新邀请码必须可用: %v", err)
	}
	register(t, svc, "still-otp@example.com", "Writer123")
}

func TestInviteSettingsPersistenceAndAccess(t *testing.T) {
	dir := t.TempDir()
	repo, err := newFSRepository(dir)
	if err != nil {
		t.Fatal(err)
	}
	svc := newService(repo, nil, slog.New(slog.DiscardHandler))
	for _, ctx := range []context.Context{context.Background(), ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"})} {
		if _, err := svc.AdminRegistrationSettings(ctx); !errors.Is(err, ErrForbidden) {
			t.Fatalf("读取权限: %v", err)
		}
		if _, err := svc.AdminUpdateRegistrationSettings(ctx, UpdateRegistrationSettingsReq{InviteEnabled: true, InviteCode: "Invite_123"}); !errors.Is(err, ErrForbidden) {
			t.Fatalf("更新权限: %v", err)
		}
	}
	for _, code := range []string{"short", "邀请码12345678", "has space123", strings.Repeat("a", 65)} {
		if _, err := svc.AdminUpdateRegistrationSettings(inviteAdminContext(), UpdateRegistrationSettingsReq{InviteEnabled: true, InviteCode: code}); !errors.Is(err, ErrInviteSettings) {
			t.Fatalf("非法邀请码 %q: %v", code, err)
		}
	}
	settings, err := svc.AdminUpdateRegistrationSettings(inviteAdminContext(), UpdateRegistrationSettingsReq{InviteEnabled: true, InviteCode: "Invite_123"})
	if err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "users.json"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "Invite_123") {
		t.Fatal("邀请码原文不得落盘")
	}
	encoded, err := json.Marshal(settings)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "inviteHash") || strings.Contains(string(encoded), "Invite_123") {
		t.Fatal("后台响应不得暴露密钥")
	}
	reloaded, err := newFSRepository(dir)
	if err != nil {
		t.Fatal(err)
	}
	restored := newService(reloaded, nil, slog.New(slog.DiscardHandler))
	if _, err := restored.RegisterWithInvite(context.Background(), InviteRegisterReq{Phone: "13800001234", Password: "Writer123", InviteCode: "Invite_123"}); err != nil {
		t.Fatalf("重启后设置丢失: %v", err)
	}
	previous := reloaded.data.Registration
	reloaded.path = filepath.Join(dir, "missing", "users.json")
	if _, err := reloaded.SaveRegistrationSettings(context.Background(), false, ""); err == nil {
		t.Fatal("落盘失败应报错")
	}
	if reloaded.data.Registration != previous {
		t.Fatal("落盘失败不应改变内存开关")
	}
}

type unavailableSettingsRepository struct{ Repository }

func (unavailableSettingsRepository) RegistrationSettings(context.Context) (registrationSettingsEntity, error) {
	return registrationSettingsEntity{}, errors.New("storage unavailable")
}

func TestInviteSettingsFailClosed(t *testing.T) {
	svc := newService(unavailableSettingsRepository{}, nil, slog.New(slog.DiscardHandler))
	if _, err := svc.RegistrationOptions(context.Background()); err == nil {
		t.Fatal("存储失败应返回错误")
	}
	if _, err := svc.RegisterWithInvite(context.Background(), InviteRegisterReq{Phone: "13800001234", Password: "Writer123", InviteCode: "Invite_123"}); err == nil {
		t.Fatal("无法读取配置时不得注册")
	}
}
