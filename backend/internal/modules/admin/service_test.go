package admin

import (
	"context"
	"errors"
	"testing"

	"backend/internal/pkg/ctxutil"
)

type fakeUsers struct {
	settings      RegistrationSettingsDTO
	settingsCalls int
	updatedID     int64
	role          string
	status        string
	listRole      string
	listStatus    string
	trendDays     int
}

func (f *fakeUsers) RegistrationSettings(context.Context) (RegistrationSettingsDTO, error) {
	f.settingsCalls++
	return f.settings, nil
}

func (f *fakeUsers) UpdateRegistrationSettings(_ context.Context, req UpdateRegistrationSettingsReq) (RegistrationSettingsDTO, error) {
	f.settingsCalls++
	f.settings.InviteEnabled = req.InviteEnabled
	if req.InviteCode != "" {
		f.settings.HasInviteCode = true
	}
	return f.settings, nil
}

func TestRegistrationSettingsAccess(t *testing.T) {
	users := &fakeUsers{}
	svc := newService(users)
	for _, ctx := range []context.Context{
		context.Background(),
		ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"}),
	} {
		if _, err := svc.RegistrationSettings(ctx); err == nil {
			t.Fatal("非管理员不能读取注册设置")
		}
		if _, err := svc.UpdateRegistrationSettings(ctx, UpdateRegistrationSettingsReq{InviteEnabled: true}); err == nil {
			t.Fatal("非管理员不能修改注册设置")
		}
	}
	if users.settingsCalls != 0 {
		t.Fatal("越权请求不应到达用户模块")
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
	dto, err := svc.UpdateRegistrationSettings(ctx, UpdateRegistrationSettingsReq{InviteEnabled: true, InviteCode: "Invite123"})
	if err != nil || !dto.InviteEnabled || !dto.HasInviteCode {
		t.Fatalf("保存注册设置失败: %+v %v", dto, err)
	}
	dto, err = svc.RegistrationSettings(ctx)
	if err != nil || !dto.InviteEnabled {
		t.Fatalf("读取注册设置失败: %+v %v", dto, err)
	}
}

func (f *fakeUsers) ListUsers(_ context.Context, _, role, status string, page, pageSize int) (UserPageDTO, error) {
	f.listRole, f.listStatus = role, status
	return UserPageDTO{List: []UserDTO{{ID: 2, Nickname: "作者", Role: "user", Status: "active"}}, Total: 1, Page: page, PageSize: pageSize}, nil
}

func (f *fakeUsers) UpdateUser(_ context.Context, id int64, role, status string) error {
	f.updatedID, f.role, f.status = id, role, status
	return nil
}

func (f *fakeUsers) UserStats(context.Context) (UserStatsDTO, error) {
	return UserStatsDTO{Total: 9, Active: 8, Disabled: 1, Admins: 1}, nil
}

func (f *fakeUsers) RegTrend(_ context.Context, days int) ([]TrendPointDTO, error) {
	f.trendDays = days
	return []TrendPointDTO{{Date: "2026-07-17", Email: 2, Phone: 1}}, nil
}

func TestAdminService(t *testing.T) {
	users := &fakeUsers{}
	svc := newService(users)
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})

	stats, err := svc.Stats(ctx)
	if err != nil || stats.Users.Total != 9 || stats.Users.Disabled != 1 {
		t.Fatalf("管理统计异常: %v, %+v", err, stats)
	}
	page, err := svc.ListUsers(ctx, "", "admin", "active", 1, 20)
	if err != nil || page.Total != 1 {
		t.Fatalf("用户列表异常: %v, %+v", err, page)
	}
	if users.listRole != "admin" || users.listStatus != "active" {
		t.Fatalf("筛选参数未透传: %+v", users)
	}
	trend, err := svc.Trend(ctx, 0)
	if err != nil || trend.Days != 14 || users.trendDays != 14 || len(trend.List) != 1 {
		t.Fatalf("注册趋势异常(days 越界应回落 14): %v, %+v", err, trend)
	}
	if err := svc.UpdateUser(ctx, 2, UpdateUserReq{Role: "user", Status: "disabled"}); err != nil {
		t.Fatal(err)
	}
	if users.updatedID != 2 || users.status != "disabled" {
		t.Fatalf("用户更新未传递: %+v", users)
	}
	guest := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"})
	if _, err := svc.Stats(guest); !errors.Is(err, ErrForbidden) {
		t.Fatalf("非管理员应被拒绝: %v", err)
	}
}
