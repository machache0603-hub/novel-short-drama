package user

import (
	"context"
	"errors"
	"log/slog"
	"testing"
	"time"

	"backend/internal/pkg/ctxutil"
)

func newTestService(t *testing.T) *service {
	t.Helper()
	repo, err := newFSRepository(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return newService(repo, nil, slog.New(slog.DiscardHandler), true)
}

// register 走完整的 发送验证码 → 注册 流程,返回登录凭证。
func register(t *testing.T, svc *service, account, password string) AuthResp {
	t.Helper()
	code, err := svc.SendCode(context.Background(), SendCodeReq{Target: account, Scene: "register"})
	if err != nil {
		t.Fatalf("SendCode(register %s): %v", account, err)
	}
	resp, err := svc.Register(context.Background(), RegisterReq{Account: account, Code: code.DevCode, Password: password})
	if err != nil {
		t.Fatalf("Register(%s): %v", account, err)
	}
	return resp
}

func TestRegisterAndPasswordLogin(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()

	reg := register(t, svc, "13800001234", "abc12345")
	if reg.Token == "" || reg.User.Role != "user" {
		t.Fatalf("注册返回异常: %+v", reg)
	}
	if reg.User.Phone != "138****1234" {
		t.Fatalf("手机号未打码: %s", reg.User.Phone)
	}

	// 注册成功的令牌立即可用
	u, err := svc.ValidateToken(ctx, reg.Token)
	if err != nil || u.ID != reg.User.ID {
		t.Fatalf("ValidateToken: %v, %+v", err, u)
	}

	cases := []struct {
		name    string
		req     LoginReq
		wantErr error
	}{
		{"密码正确", LoginReq{Mode: "password", Account: "13800001234", Password: "abc12345"}, nil},
		{"密码错误", LoginReq{Mode: "password", Account: "13800001234", Password: "wrong123"}, ErrBadCredentials},
		{"账号不存在", LoginReq{Mode: "password", Account: "13911112222", Password: "abc12345"}, ErrBadCredentials},
		{"账号格式非法", LoginReq{Mode: "password", Account: "12345", Password: "abc12345"}, ErrBadAccount},
	}
	for _, tc := range cases {
		_, err := svc.Login(ctx, tc.req)
		if !errors.Is(err, tc.wantErr) {
			t.Errorf("%s: err = %v, want %v", tc.name, err, tc.wantErr)
		}
	}
}

func TestRegisterValidation(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()

	if _, err := svc.SendCode(ctx, SendCodeReq{Target: "not-an-account", Scene: "register"}); !errors.Is(err, ErrBadAccount) {
		t.Errorf("非法账号: %v", err)
	}
	if _, err := svc.SendCode(ctx, SendCodeReq{Target: "13800001234", Scene: "hack"}); !errors.Is(err, ErrBadScene) {
		t.Errorf("非法场景: %v", err)
	}
	if _, err := svc.Register(ctx, RegisterReq{Account: "13800001234", Code: "123456", Password: "short"}); !errors.Is(err, ErrWeakPassword) {
		t.Errorf("弱密码: %v", err)
	}
	if _, err := svc.Register(ctx, RegisterReq{Account: "13800001234", Code: "000000", Password: "abc12345"}); !errors.Is(err, ErrCodeInvalid) {
		t.Errorf("未发送过验证码: %v", err)
	}

	// 已注册账号再次发送注册验证码
	register(t, svc, "13800001234", "abc12345")
	svc.codeLimits.now = func() time.Time { return time.Now().Add(time.Minute) }
	if resp, err := svc.SendCode(ctx, SendCodeReq{Target: "13800001234", Scene: "register"}); err != nil || resp.Message != codeGenericMessage || resp.DevCode != "" {
		t.Errorf("重复注册: %v", err)
	}
}

func TestSendCodeRateLimit(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()
	base := time.Now()
	svc.codes.now = func() time.Time { return base }
	svc.codeLimits.now = func() time.Time { return base }

	if _, err := svc.SendCode(ctx, SendCodeReq{Target: "13800001234", Scene: "login"}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SendCode(ctx, SendCodeReq{Target: "13800001234", Scene: "login"}); !errors.Is(err, ErrCodeSendLimited) {
		t.Fatalf("60s 内重发应被限频: %v", err)
	}
	svc.codes.now = func() time.Time { return base.Add(codeResendGap) }
	svc.codeLimits.now = svc.codes.now
	if _, err := svc.SendCode(ctx, SendCodeReq{Target: "13800001234", Scene: "login"}); err != nil {
		t.Fatalf("间隔后重发: %v", err)
	}
}

func TestCodeLoginAutoCreates(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()

	code, err := svc.SendCode(ctx, SendCodeReq{Target: "writer@example.com", Scene: "login"})
	if err != nil {
		t.Fatal(err)
	}
	resp, err := svc.Login(ctx, LoginReq{Mode: "code", Account: "writer@example.com", Code: code.DevCode})
	if err != nil {
		t.Fatalf("验证码登录自动建号: %v", err)
	}
	if resp.User.Email != "writer@example.com" || resp.User.Nickname != "writer" {
		t.Fatalf("自动建号信息异常: %+v", resp.User)
	}
	// 自动建号未设置密码,密码登录必须失败
	if _, err := svc.Login(ctx, LoginReq{Mode: "password", Account: "writer@example.com", Password: "abc12345"}); !errors.Is(err, ErrBadCredentials) {
		t.Fatalf("空密码账号的密码登录应失败: %v", err)
	}
	// 验证码只能用一次
	if _, err := svc.Login(ctx, LoginReq{Mode: "code", Account: "writer@example.com", Code: code.DevCode}); !errors.Is(err, ErrCodeInvalid) {
		t.Fatalf("验证码复用应失败: %v", err)
	}
}

func TestResetPasswordRevokesSessions(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()

	reg := register(t, svc, "13800001234", "abc12345")
	svc.codeLimits.now = func() time.Time { return time.Now().Add(time.Minute) }

	code, err := svc.SendCode(ctx, SendCodeReq{Target: "13800001234", Scene: "reset"})
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.ResetPassword(ctx, ResetReq{Account: "13800001234", Code: code.DevCode, Password: "new12345"}); err != nil {
		t.Fatalf("ResetPassword: %v", err)
	}
	// 旧会话全部失效
	if _, err := svc.ValidateToken(ctx, reg.Token); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("重置后旧会话应失效: %v", err)
	}
	// 旧密码失效、新密码可登录
	if _, err := svc.Login(ctx, LoginReq{Mode: "password", Account: "13800001234", Password: "abc12345"}); !errors.Is(err, ErrBadCredentials) {
		t.Fatalf("旧密码应失效: %v", err)
	}
	if _, err := svc.Login(ctx, LoginReq{Mode: "password", Account: "13800001234", Password: "new12345"}); err != nil {
		t.Fatalf("新密码登录: %v", err)
	}
	// Unknown accounts receive the same response, without sending a code.
	if resp, err := svc.SendCode(ctx, SendCodeReq{Target: "13999998888", Scene: "reset"}); err != nil || resp.Message != codeGenericMessage || resp.DevCode != "" {
		t.Fatalf("未注册账号找回: %v", err)
	}
}

func TestMeAndLogout(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()

	reg := register(t, svc, "writer@example.com", "abc12345")
	cu, err := svc.ValidateToken(ctx, reg.Token)
	if err != nil {
		t.Fatal(err)
	}
	authed := ctxutil.WithAuthToken(ctxutil.WithCurrentUser(ctx, cu), reg.Token)

	me, err := svc.Me(authed)
	if err != nil || me.Email != "writer@example.com" {
		t.Fatalf("Me: %v, %+v", err, me)
	}
	if _, err := svc.Me(ctx); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("未登录 Me 应 401: %v", err)
	}

	if err := svc.Logout(authed); err != nil {
		t.Fatalf("Logout: %v", err)
	}
	if _, err := svc.ValidateToken(ctx, reg.Token); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("登出后令牌应失效: %v", err)
	}
}

// fakeSender 只支持邮箱通道的发送器:手机号返回 ErrChannelUnsupported,可注入失败。
type fakeSender struct {
	sent []string
	fail error
}

func (f *fakeSender) Send(_ context.Context, scene, kind, target, code string) error {
	if kind == "phone" {
		return ErrChannelUnsupported
	}
	if f.fail != nil {
		return f.fail
	}
	f.sent = append(f.sent, scene+"|"+target+"|"+code)
	return nil
}

func TestSendCodeChannels(t *testing.T) {
	svc := newTestService(t)
	sender := &fakeSender{}
	svc.sender = sender
	ctx := context.Background()

	// 邮箱通道:真实发送,不回传 devCode
	resp, err := svc.SendCode(ctx, SendCodeReq{Target: "writer@example.com", Scene: "login"})
	if err != nil {
		t.Fatal(err)
	}
	if resp.DevCode != "" || len(sender.sent) != 1 {
		t.Fatalf("邮箱应走真实发送: devCode=%q sent=%v", resp.DevCode, sender.sent)
	}

	// 手机通道:发送器不支持,回落模拟模式(devCode 返回)
	resp, err = svc.SendCode(ctx, SendCodeReq{Target: "13800001234", Scene: "login"})
	if err != nil {
		t.Fatal(err)
	}
	if resp.DevCode == "" {
		t.Fatal("手机号应回落模拟模式并返回 devCode")
	}

	// Failed deliveries still consume anti-abuse quota.
	sender.fail = errors.New("smtp down")
	if _, err := svc.SendCode(ctx, SendCodeReq{Target: "retry@example.com", Scene: "login"}); err == nil {
		t.Fatal("发送失败应报错")
	}
	sender.fail = nil
	if _, err := svc.SendCode(ctx, SendCodeReq{Target: "retry@example.com", Scene: "login"}); !errors.Is(err, ErrCodeChallenge) {
		t.Fatalf("失败后不应无限重试: %v", err)
	}
}

func TestSendCodeDisabledWithoutProvider(t *testing.T) {
	repo, err := newFSRepository(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := newService(repo, nil, slog.New(slog.DiscardHandler), false)
	if _, err := svc.SendCode(context.Background(), SendCodeReq{
		Target: "writer@example.com", Scene: "login",
	}); !errors.Is(err, ErrChannelUnavailable) {
		t.Fatalf("生产模式不得泄露模拟验证码: %v", err)
	}
}

func TestEnsureAdminSeedsOnce(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()
	const adminEmail = "owner@example.com"
	const adminPassword = "Strong123"

	if err := svc.ensureAdmin(ctx, adminEmail, adminPassword); err != nil {
		t.Fatal(err)
	}
	admin, err := svc.repo.UserByAccount(ctx, "email", adminEmail)
	if err != nil || admin.Role != "admin" {
		t.Fatalf("默认管理员未创建: %v, %+v", err, admin)
	}
	// 幂等:再次调用不报错、不重复创建
	if err := svc.ensureAdmin(ctx, "", ""); err != nil {
		t.Fatal(err)
	}
	// 默认管理员可密码登录
	if _, err := svc.Login(ctx, LoginReq{Mode: "password", Account: adminEmail, Password: adminPassword}); err != nil {
		t.Fatalf("默认管理员登录: %v", err)
	}
}

func TestEnsureAdminRequiresExplicitPassword(t *testing.T) {
	svc := newTestService(t)
	if err := svc.ensureAdmin(context.Background(), "owner@example.com", ""); err == nil {
		t.Fatal("无管理员的首次启动必须拒绝空初始密码")
	}
}

func TestAdminUserManagementAndDisableRevokesSession(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()
	if err := svc.ensureAdmin(ctx, "owner@example.com", "Strong123"); err != nil {
		t.Fatal(err)
	}
	adminUser, err := svc.repo.UserByAccount(ctx, "email", "owner@example.com")
	if err != nil {
		t.Fatal(err)
	}
	writer := register(t, svc, "writer@example.com", "Writer123")
	adminCtx := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: adminUser.ID, Role: "admin", Name: adminUser.Nickname})

	page, err := svc.AdminListUsers(adminCtx, "writer", "", "", 1, 20)
	if err != nil || page.Total != 1 || page.List[0].Status != "active" {
		t.Fatalf("管理员查询用户异常: %v, %+v", err, page)
	}
	if err := svc.AdminUpdateUser(adminCtx, writer.User.ID, "user", "disabled"); err != nil {
		t.Fatalf("停用用户: %v", err)
	}
	if _, err := svc.ValidateToken(ctx, writer.Token); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("停用应立即撤销会话: %v", err)
	}
	if _, err := svc.Login(ctx, LoginReq{Mode: "password", Account: "writer@example.com", Password: "Writer123"}); !errors.Is(err, ErrAccountDisabled) {
		t.Fatalf("停用账号不得签发新会话: %v", err)
	}
	stats, err := svc.AdminStats(adminCtx)
	if err != nil || stats.Total != 2 || stats.Disabled != 1 || stats.Admins != 1 {
		t.Fatalf("用户统计异常: %v, %+v", err, stats)
	}
	if err := svc.AdminUpdateUser(adminCtx, adminUser.ID, "user", "active"); !errors.Is(err, ErrSelfProtection) {
		t.Fatalf("应禁止管理员移除自己的角色: %v", err)
	}
}

func TestAdminListUsersFilters(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()
	if err := svc.ensureAdmin(ctx, "owner@example.com", "Strong123"); err != nil {
		t.Fatal(err)
	}
	adminUser, err := svc.repo.UserByAccount(ctx, "email", "owner@example.com")
	if err != nil {
		t.Fatal(err)
	}
	writer := register(t, svc, "writer@example.com", "Writer123")
	adminCtx := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: adminUser.ID, Role: "admin"})
	if err := svc.AdminUpdateUser(adminCtx, writer.User.ID, "user", "disabled"); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name      string
		role      string
		status    string
		wantTotal int
		wantFirst int64
		wantErr   error
	}{
		{"按角色筛选管理员", "admin", "", 1, adminUser.ID, nil},
		{"按状态筛选停用", "", "disabled", 1, writer.User.ID, nil},
		{"组合筛选无结果", "admin", "disabled", 0, 0, nil},
		{"非法角色", "boss", "", 0, 0, ErrInvalidAdminFilter},
		{"非法状态", "", "frozen", 0, 0, ErrInvalidAdminFilter},
	}
	for _, tc := range cases {
		page, err := svc.AdminListUsers(adminCtx, "", tc.role, tc.status, 1, 20)
		if !errors.Is(err, tc.wantErr) {
			t.Errorf("%s: err = %v, want %v", tc.name, err, tc.wantErr)
			continue
		}
		if err != nil {
			continue
		}
		if page.Total != tc.wantTotal {
			t.Errorf("%s: total = %d, want %d", tc.name, page.Total, tc.wantTotal)
			continue
		}
		if tc.wantTotal > 0 && page.List[0].ID != tc.wantFirst {
			t.Errorf("%s: first id = %d, want %d", tc.name, page.List[0].ID, tc.wantFirst)
		}
	}
}

func TestAdminRegTrend(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()
	if err := svc.ensureAdmin(ctx, "owner@example.com", "Strong123"); err != nil {
		t.Fatal(err)
	}
	adminUser, err := svc.repo.UserByAccount(ctx, "email", "owner@example.com")
	if err != nil {
		t.Fatal(err)
	}
	register(t, svc, "writer@example.com", "Writer123")
	register(t, svc, "13800001234", "Writer123")
	adminCtx := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: adminUser.ID, Role: "admin"})

	points, err := svc.AdminRegTrend(adminCtx, 14)
	if err != nil {
		t.Fatalf("AdminRegTrend: %v", err)
	}
	if len(points) != 14 {
		t.Fatalf("应返回完整 14 天序列,实际 %d 天", len(points))
	}
	today := time.Now().Format("2006-01-02")
	last := points[len(points)-1]
	if last.Date != today || last.Email != 2 || last.Phone != 1 {
		t.Fatalf("今日计数异常: %+v(管理员 + 邮箱注册 = 2 email,手机注册 = 1 phone)", last)
	}
	// 非法 days 回落默认 14
	points, err = svc.AdminRegTrend(adminCtx, 0)
	if err != nil || len(points) != 14 {
		t.Fatalf("days 越界应回落 14: %v, %d", err, len(points))
	}
	// 非管理员拒绝
	guest := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 99, Role: "user"})
	if _, err := svc.AdminRegTrend(guest, 14); !errors.Is(err, ErrForbidden) {
		t.Fatalf("非管理员应被拒绝: %v", err)
	}
}
