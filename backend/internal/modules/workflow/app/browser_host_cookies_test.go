package app

import (
	"context"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

func TestHostedCookieValidityControlsDispatchAndStaleChecksCannotRestoreLogin(t *testing.T) {
	now := time.Now()
	d := domain.BrowserVideoDevice{ID: "host", Hosted: true, HostProvisioned: true, LastSeen: now, HostSession: domain.HostedSession{Status: "valid", CheckedAt: now.UnixMilli()}, Pool: &domain.BrowserPoolAccount{Enabled: true, DailyLimit: 5, Models: []string{"seedance-2.0-fast"}}}
	s := domain.BrowserVideoState{Devices: []domain.BrowserVideoDevice{d}, Pool: &domain.BrowserPoolSettings{Enabled: true, Concurrency: 1}}
	if poolCandidate(s, "seedance-2.0-fast", now) != d.ID {
		t.Fatal("有效服务器账号没有被选中")
	}
	for _, status := range []string{"unchecked", "checking", "expired", "verification", "network_error", "unknown"} {
		s.Devices[0].HostSession.Status = status
		if poolCandidate(s, "seedance-2.0-fast", now) != "" {
			t.Fatal("未确认登录的账号被派发", status)
		}
	}
	s.Devices[0] = d
	if poolCandidate(s, "seedance-2.0-fast", now.Add(36*time.Minute)) != "" {
		t.Fatal("使用过期检查结果")
	}
	d.HostLoginInvalidAt = now.Add(time.Second).UnixMilli()
	d.HostSession.Status = "expired"
	d.Pool.BlockedReason = "login"
	syncHostedSession(&d, domain.HostedSession{Status: "valid", CheckedAt: now.UnixMilli()})
	if d.HostSession.Status != "expired" || d.Pool.BlockedReason != "login" {
		t.Fatal("旧检查覆盖了新的登录失败")
	}
	syncHostedSession(&d, domain.HostedSession{Status: "valid", CheckedAt: now.Add(2 * time.Second).UnixMilli()})
	if d.HostSession.Status != "valid" || d.Pool.BlockedReason != "" {
		t.Fatal("重新核验后未恢复")
	}
}

func TestHostedCookieReplacementClearsOnlyCanvasAndPreservesQuota(t *testing.T) {
	d := domain.BrowserVideoDevice{CanvasCache: domain.BrowserVideoCanvasCache{URL: "https://www.doubao.com/chat/123", Revision: 8}, HostSession: domain.HostedSession{Revision: 1}, Pool: &domain.BrowserPoolAccount{Submitted: 2, DailyLimit: 5, BlockedReason: "quota_exhausted"}}
	syncHostedSession(&d, domain.HostedSession{Revision: 2, Status: "unchecked", CheckRequested: true})
	if d.CanvasCache.URL != "" || d.CanvasCache.Revision != 9 || d.Pool.Submitted != 2 || d.Pool.BlockedReason != "quota_exhausted" {
		t.Fatal(d)
	}
	syncHostedSession(&d, domain.HostedSession{Revision: 2, Status: "valid", CheckedAt: time.Now().UnixMilli()})
	if d.CanvasCache.Revision != 9 || d.Pool.BlockedReason != "quota_exhausted" {
		t.Fatal("重复同步或登录检查改变了额度状态")
	}
}

func TestHostedCookieChecksWaitForGenerationAndResumeAfterwards(t *testing.T) {
	d := domain.BrowserVideoDevice{ID: "a", Hosted: true, HostProvisioned: true, Pool: &domain.BrowserPoolAccount{}, HostSession: domain.HostedSession{CheckRequested: true}}
	s := domain.BrowserVideoState{Devices: []domain.BrowserVideoDevice{d}, Jobs: []domain.BrowserVideoJob{{ID: "j", DeviceID: "a", Phase: "generating"}}}
	if nextHostedCheck(s, time.Now()) != "" {
		t.Fatal("登录检查中断生成")
	}
	s.Jobs[0].Phase = "attention"
	if nextHostedCheck(s, time.Now()) != "" {
		t.Fatal("暂停的未确定任务被替换")
	}
	s.Jobs[0].Phase = "done"
	if nextHostedCheck(s, time.Now()) != "a" {
		t.Fatal("任务完成后未继续检查")
	}
}

func TestHostedCookieManagementRequiresWritableAdminAndComputerPoolDisabled(t *testing.T) {
	s := newTestService(t)
	s.browserVideos = repository.NewBrowserVideoStore(t.TempDir(), nil)
	for _, ctx := range []context.Context{testWorkflowContext(), ctxutil.WithReadOnly(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 9, Role: "admin"}), true)} {
		if _, err := s.ImportHostedCookies(ctx, domain.HostedCookieImports{}); err == nil {
			t.Fatal("非管理员导入")
		}
		if _, err := s.ReadHostedCookies(ctx, "aaaaaaaaaaaaaaaaaaaaaaaa"); err == nil {
			t.Fatal("非管理员读取 Cookie")
		}
	}
	admin := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 9, Role: "admin"})
	if _, err := s.BrowserPoolPairing(admin); err == nil {
		t.Fatal("仍允许创建电脑号池")
	}
	if _, err := s.BrowserPair(admin, "pool.old-pairing", "旧号池"); err == nil {
		t.Fatal("旧号池邀请码仍可使用")
	}
	if _, err := s.BrowserPairing(testWorkflowContext()); err != nil {
		t.Fatal("个人电脑配对被删除", err)
	}
}

func TestWebsitePoolRejectsUnverifiedOrComputerAccountBeforeBilling(t *testing.T) {
	for _, mode := range []string{"computer", "expired", "network_error", "unchecked"} {
		t.Run(mode, func(t *testing.T) {
			s, admin, _, billing := poolFixture(t, 1, 2)
			state, err := s.browserVideos.Load(admin, 0)
			if err != nil {
				t.Fatal(err)
			}
			if mode == "computer" {
				state.Devices[0].Hosted = false
			} else {
				state.Devices[0].HostSession.Status = mode
			}
			if err = s.saveBrowserState(admin, 0, state); err != nil {
				t.Fatal(err)
			}
			ctx := testWorkflowContext()
			wf, err := s.Create(ctx, "登录状态收费边界")
			if err != nil {
				t.Fatal(err)
			}
			if err = s.Save(ctx, wf.Workflow.ID, SaveReq{Name: "登录状态收费边界", Nodes: []NodeDTO{{ID: "v", Role: roleVideo, Model: "browser:pool:seedance-2.0-fast", Input: "营地风景"}}}); err != nil {
				t.Fatal(err)
			}
			if _, err = s.StartRun(ctx, wf.Workflow.ID, "v", "single"); err == nil {
				t.Fatal("没有可用服务器账号仍允许提交")
			}
			if len(billing.quotes) != 0 {
				t.Fatal("无可用账号仍预占余额")
			}
		})
	}
}
