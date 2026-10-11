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

type fakeBalances struct {
	ids []int64
}

type fakeContent struct {
	contentUser int64
	assetUser   int64
	assetID     string
}

func (f *fakeContent) UserContent(_ context.Context, userID int64) (any, error) {
	f.contentUser = userID
	return map[string]string{"ok": "yes"}, nil
}

func (f *fakeContent) UserAsset(_ context.Context, userID int64, assetID string) (UserAssetFile, error) {
	f.assetUser, f.assetID = userID, assetID
	return UserAssetFile{Name: "cover.png", Mime: "image/png", Data: []byte("data")}, nil
}

func (f *fakeBalances) Balances(_ context.Context, ids []int64) (map[int64]string, error) {
	f.ids = append([]int64(nil), ids...)
	return map[int64]string{2: "12.500000"}, nil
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

func TestAdminListUsersIncludesBalances(t *testing.T) {
	users := &fakeUsers{}
	balances := &fakeBalances{}
	svc := newService(users, balances)
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})

	page, err := svc.ListUsers(ctx, "", "", "", 1, 20)
	if err != nil {
		t.Fatalf("用户列表读取余额失败: %v", err)
	}
	if len(page.List) != 1 || page.List[0].Balance != "12.500000" {
		t.Fatalf("用户列表未附带余额: %+v", page.List)
	}
	if len(balances.ids) != 1 || balances.ids[0] != 2 {
		t.Fatalf("余额查询用户不正确: %+v", balances.ids)
	}
}

func TestAdminUserContentAccess(t *testing.T) {
	reader := &fakeContent{}
	svc := newService(&fakeUsers{})
	svc.SetContentReader(reader)
	adminCtx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "admin"})
	content, err := svc.UserContent(adminCtx, 7)
	if err != nil || content == nil || reader.contentUser != 7 {
		t.Fatalf("管理员读取用户内容失败: %v, %+v", err, content)
	}
	file, err := svc.UserAsset(adminCtx, 7, "as_demo")
	if err != nil || file.Name != "cover.png" || reader.assetUser != 7 || reader.assetID != "as_demo" {
		t.Fatalf("管理员读取用户资产失败: %v, %+v", err, file)
	}
	guest := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"})
	if _, err := svc.UserContent(guest, 7); !errors.Is(err, ErrForbidden) {
		t.Fatalf("非管理员应被拒绝查看用户内容: %v", err)
	}
}
