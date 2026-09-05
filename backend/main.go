// 唯一组装点(composition root):加载配置 → 建依赖 → 装配模块 → 启动。
package main

import (
	"context"
	"fmt"
	"log"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"backend/internal/config"
	"backend/internal/database"
	"backend/internal/middleware"
	"backend/internal/modules/admin"
	"backend/internal/modules/asset"
	"backend/internal/modules/preset"
	"backend/internal/modules/remote"
	"backend/internal/modules/user"
	"backend/internal/modules/workflow"
	"backend/internal/modules/workspace"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/mailer"
	"backend/internal/pkg/response"
	"backend/internal/server"
)

// emailCodeSender 把 SMTP 发信适配成 user 模块的验证码发送器:
// 只支持邮箱通道,手机号返回 ErrChannelUnsupported 由模块回落模拟模式(短信服务商未接入)。
type emailCodeSender struct {
	cfg mailer.Config
}

var codeSceneNames = map[string]string{"register": "注册", "login": "登录", "reset": "重置密码"}

func (s emailCodeSender) Send(ctx context.Context, scene, kind, target, code string) error {
	if kind != "email" {
		return user.ErrChannelUnsupported
	}
	name := codeSceneNames[scene]
	if name == "" {
		name = "验证"
	}
	subject := "【穹智堂】" + name + "验证码:" + code
	body := `<div style="max-width:480px;margin:24px auto;padding:32px 36px;background:#0a111b;border:1px solid #1e3138;border-radius:16px;color:#dfeef4;font-family:'PingFang SC','Microsoft YaHei',sans-serif;">` +
		`<p style="margin:0 0 2px;font-size:20px;letter-spacing:6px;color:#5fd4e8;font-weight:700;">穹智堂</p>` +
		`<p style="margin:0 0 26px;font-size:12px;letter-spacing:2px;color:#8ba6b4;">智能创作工作站</p>` +
		`<p style="margin:0 0 10px;font-size:14px;">你正在进行<b style="color:#e8b45f;">` + name + `</b>操作,验证码:</p>` +
		`<p style="margin:0 0 18px;font-size:34px;letter-spacing:10px;font-weight:700;color:#5fd4e8;">` + code + `</p>` +
		`<p style="margin:0;font-size:12px;color:#8ba6b4;">10 分钟内有效,请勿泄露给任何人;若非本人操作,请忽略本邮件。</p>` +
		`</div>`
	return mailer.Send(ctx, s.cfg, target, subject, body)
}

// assetFileReader 把 asset 模块的 Service 适配成 workflow 的 AssetReader 消费者接口。
type assetFileReader struct{ svc asset.Service }

func (a assetFileReader) ReadAsset(ctx context.Context, id string) (workflow.AssetFile, error) {
	dto, data, err := a.svc.File(ctx, id)
	if err != nil {
		return workflow.AssetFile{}, err
	}
	return workflow.AssetFile{Name: dto.Name, Mime: dto.Mime, Data: data}, nil
}

// assetFileWriter 把 asset 模块的上传能力适配成 workflow 的 AssetWriter 消费者接口,
// 视频等媒体产物经它写回资产库。
type assetFileWriter struct{ svc asset.Service }

func (a assetFileWriter) SaveAsset(ctx context.Context, dir, name string, data []byte) (string, error) {
	items, err := a.svc.Upload(ctx, dir, []asset.UploadFile{{RelPath: name, Data: data}}, "")
	if err != nil {
		return "", err
	}
	if len(items) == 0 {
		return "", fmt.Errorf("save asset %s: empty upload result", name)
	}
	return items[0].ID, nil
}

// characterCardReader 把 preset 模块的角色卡适配成 workflow 的 CharacterReader 消费者接口。
type characterCardReader struct{ svc preset.Service }

func (c characterCardReader) CharacterCard(ctx context.Context, name string) (workflow.CharacterCard, error) {
	card, err := c.svc.CharacterCard(ctx, name)
	if err != nil {
		return workflow.CharacterCard{}, err
	}
	return workflow.CharacterCard{
		Name: card.Name, Aliases: card.Aliases,
		Description: card.Description, PrimaryAssetID: card.PrimaryAssetID,
		Relations: card.Relations,
	}, nil
}

// adminUserManager 在唯一组装点转换 user 与 admin 的 DTO，两个业务模块不相互引用。
type adminUserManager struct{ svc user.Service }

func (a adminUserManager) RegistrationSettings(ctx context.Context) (admin.RegistrationSettingsDTO, error) {
	dto, err := a.svc.AdminRegistrationSettings(ctx)
	if err != nil {
		return admin.RegistrationSettingsDTO{}, err
	}
	return admin.RegistrationSettingsDTO{InviteEnabled: dto.InviteEnabled, HasInviteCode: dto.HasInviteCode}, nil
}

func (a adminUserManager) UpdateRegistrationSettings(ctx context.Context, req admin.UpdateRegistrationSettingsReq) (admin.RegistrationSettingsDTO, error) {
	dto, err := a.svc.AdminUpdateRegistrationSettings(ctx, user.UpdateRegistrationSettingsReq{
		InviteEnabled: req.InviteEnabled, InviteCode: req.InviteCode,
	})
	if err != nil {
		return admin.RegistrationSettingsDTO{}, err
	}
	return admin.RegistrationSettingsDTO{InviteEnabled: dto.InviteEnabled, HasInviteCode: dto.HasInviteCode}, nil
}

func (a adminUserManager) ListUsers(ctx context.Context, query, role, status string, page, pageSize int) (admin.UserPageDTO, error) {
	p, err := a.svc.AdminListUsers(ctx, query, role, status, page, pageSize)
	if err != nil {
		return admin.UserPageDTO{}, err
	}
	items := make([]admin.UserDTO, len(p.List))
	for i, item := range p.List {
		items[i] = admin.UserDTO{
			ID: item.ID, Phone: item.Phone, Email: item.Email, Nickname: item.Nickname,
			Role: item.Role, Status: item.Status, CreatedAt: item.CreatedAt,
		}
	}
	return admin.UserPageDTO{List: items, Total: p.Total, Page: p.Page, PageSize: p.PageSize}, nil
}

func (a adminUserManager) UpdateUser(ctx context.Context, id int64, role, status string) error {
	return a.svc.AdminUpdateUser(ctx, id, role, status)
}

func (a adminUserManager) UserStats(ctx context.Context) (admin.UserStatsDTO, error) {
	s, err := a.svc.AdminStats(ctx)
	if err != nil {
		return admin.UserStatsDTO{}, err
	}
	return admin.UserStatsDTO{Total: s.Total, Active: s.Active, Disabled: s.Disabled, Admins: s.Admins}, nil
}

func (a adminUserManager) RegTrend(ctx context.Context, days int) ([]admin.TrendPointDTO, error) {
	points, err := a.svc.AdminRegTrend(ctx, days)
	if err != nil {
		return nil, err
	}
	out := make([]admin.TrendPointDTO, len(points))
	for i, p := range points {
		out[i] = admin.TrendPointDTO{Date: p.Date, Email: p.Email, Phone: p.Phone}
	}
	return out, nil
}

func main() {
	cfg := config.Load()
	logger := slog.New(slog.NewTextHandler(os.Stdout, nil))

	// 数据库:先迁移到用户表；所有权迁移要等初始管理员存在后再执行。
	var pool *pgxpool.Pool
	if cfg.DatabaseURL != "" {
		var err error
		pool, err = database.Connect(context.Background(), cfg.DatabaseURL)
		if err != nil {
			log.Fatal(err)
		}
		defer pool.Close()
		if err := database.MigrateThrough(context.Background(), pool, "migrations", "0005b_add_user_status"); err != nil {
			log.Fatal(err)
		}
		logger.Info("已连接 PostgreSQL,用户基础迁移完成")
	} else {
		logger.Info("未配置 DATABASE_URL,使用 JSON 文件持久化")
	}

	// 验证码发送:配置 SMTP_* 后邮箱通道走真实邮件;手机号(短信服务商未接入)与
	// 未配置 SMTP 时的邮箱一律走模拟模式(验证码写日志 + 响应携带 devCode)
	var codeSender user.CodeSender
	if cfg.SMTP.Enabled() {
		codeSender = emailCodeSender{cfg: mailer.Config{
			Host: cfg.SMTP.Host, Port: cfg.SMTP.Port,
			User: cfg.SMTP.User, Pass: cfg.SMTP.Pass, FromName: cfg.SMTP.FromName,
		}}
		logger.Info("邮箱验证码走 SMTP 真实发送",
			slog.String("host", cfg.SMTP.Host), slog.String("user", cfg.SMTP.User))
	}
	userMod, err := user.New(
		cfg.UserData, pool, codeSender, logger,
		cfg.AllowDevCode, cfg.CookieSecure, cfg.AdminEmail, cfg.AdminPassword,
	)
	if err != nil {
		log.Fatal(err)
	}
	if pool != nil {
		if err := database.Migrate(context.Background(), pool, "migrations"); err != nil {
			log.Fatal(err)
		}
		logger.Info("PostgreSQL 所有迁移完成")
	}
	legacyOwnerID, err := userMod.Service().DefaultOwnerID(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	workspaceMod, err := workspace.New(cfg.WorkspaceRoot, logger, pool, legacyOwnerID)
	if err != nil {
		log.Fatal(err)
	}
	platforms := make([]workflow.PlatformAI, 0, len(cfg.AIPlatforms))
	for _, p := range cfg.AIPlatforms {
		platforms = append(platforms, workflow.PlatformAI{
			Name: p.Name, Base: p.Base, Key: p.Key, Models: p.Models, Legacy: p.Legacy,
		})
	}
	videoPlatforms := make([]workflow.PlatformVideo, 0, len(cfg.VideoPlatforms))
	for _, p := range cfg.VideoPlatforms {
		videoPlatforms = append(videoPlatforms, workflow.PlatformVideo{
			Name: p.Name, Protocol: p.Protocol, Base: p.Base, Key: p.Key, Models: p.Models,
		})
	}
	assetMod, err := asset.New(cfg.AssetData, pool, legacyOwnerID)
	if err != nil {
		log.Fatal(err)
	}
	presetMod, err := preset.New(cfg.PresetData, pool)
	if err != nil {
		log.Fatal(err)
	}
	// workflow 的节点附件/媒体产物/角色卡均经消费者接口注入,workflow 不 import asset 与 preset
	workflowMod, err := workflow.New(cfg.WorkflowData, platforms, videoPlatforms, logger, pool,
		assetFileReader{svc: assetMod.Service()}, assetFileWriter{svc: assetMod.Service()},
		characterCardReader{svc: presetMod.Service()}, legacyOwnerID)
	if err != nil {
		log.Fatal(err)
	}
	remoteMod := remote.New(logger, remote.Config{
		KnownHosts: cfg.Remote.KnownHosts, AllowPrivate: cfg.Remote.AllowPrivate,
		InsecureHostKey: cfg.Remote.InsecureHostKey,
	})
	defer remoteMod.Service().Close()
	adminMod := admin.New(adminUserManager{svc: userMod.Service()})

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/live", func(w http.ResponseWriter, _ *http.Request) {
		response.OK(w, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		if pool != nil {
			pingCtx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
			defer cancel()
			if err := pool.Ping(pingCtx); err != nil {
				logger.Error("health dependency check failed", slog.Any("err", err))
				response.Error(w, errs.ErrNotReady)
				return
			}
		}
		response.OK(w, map[string]string{"status": "ready"})
	})
	userMod.RegisterRoutes(mux)
	protected := http.NewServeMux()
	workspaceMod.RegisterRoutes(protected)
	workflowMod.RegisterRoutes(protected)
	assetMod.RegisterRoutes(protected)
	presetMod.RegisterRoutes(protected)
	remoteMod.RegisterRoutes(protected)
	adminMod.RegisterRoutes(protected)
	protectedHandler := middleware.RequireAuth(protected)
	adminHandler := middleware.RequireAdmin(protected)
	mux.Handle("/api/workspace/", protectedHandler)
	mux.Handle("/api/workflows", protectedHandler)
	mux.Handle("/api/workflows/", protectedHandler)
	mux.Handle("/api/assets", protectedHandler)
	mux.Handle("/api/assets/", protectedHandler)
	mux.Handle("/api/remote/", protectedHandler)
	mux.Handle("/api/presets/", protectedHandler)
	mux.Handle("/api/admin/", adminHandler)

	handler := middleware.Chain(mux,
		middleware.RequestLog(logger),
		middleware.Recover(logger),
		middleware.SecurityHeaders,
		middleware.CORS(cfg.CORSOrigins),
		middleware.Auth(userMod.Service()), // 解析会话 Cookie / Bearer 令牌,把当前用户写入 ctx
	)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := server.New(cfg.Port, handler, logger).Run(ctx); err != nil {
		log.Fatal(err)
	}
}
