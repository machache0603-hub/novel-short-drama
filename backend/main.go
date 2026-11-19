// 唯一组装点(composition root):加载配置 → 建依赖 → 装配模块 → 启动。
package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"log/slog"
	"math/big"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"backend/internal/config"
	"backend/internal/database"
	"backend/internal/middleware"
	"backend/internal/modules/admin"
	"backend/internal/modules/agent"
	"backend/internal/modules/asset"
	"backend/internal/modules/billing"
	"backend/internal/modules/mailsettings"
	"backend/internal/modules/preset"
	"backend/internal/modules/remote"
	"backend/internal/modules/user"
	"backend/internal/modules/videoapi"
	"backend/internal/modules/wallet"
	"backend/internal/modules/workflow"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/clientip"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/mailer"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/objectstore"
	"backend/internal/pkg/rating"
	"backend/internal/pkg/response"
	"backend/internal/server"
)

// emailCodeSender 把 SMTP 发信适配成 user 模块的验证码发送器:
// 只支持邮箱通道,手机号返回 ErrChannelUnsupported 由模块回落模拟模式(短信服务商未接入)。
type emailCodeSender struct {
	settings *mailsettings.Module
}

var codeSceneNames = map[string]string{"register": "注册", "login": "登录", "reset": "重置密码"}

func (s emailCodeSender) Send(ctx context.Context, scene, kind, target, code string) error {
	cfg, enabled := s.settings.Current()
	if kind != "email" || !enabled {
		return user.ErrChannelUnsupported
	}
	name := codeSceneNames[scene]
	if name == "" {
		name = "验证"
	}
	subject := "【漫剧造梦场】" + name + "验证码:" + code
	body := `<div style="max-width:480px;margin:24px auto;padding:32px 36px;background:#0a111b;border:1px solid #1e3138;border-radius:16px;color:#dfeef4;font-family:'PingFang SC','Microsoft YaHei',sans-serif;">` +
		`<p style="margin:0 0 2px;font-size:20px;letter-spacing:6px;color:#5fd4e8;font-weight:700;">漫剧造梦场</p>` +
		`<p style="margin:0 0 26px;font-size:12px;letter-spacing:2px;color:#8ba6b4;">智能创作工作站</p>` +
		`<p style="margin:0 0 10px;font-size:14px;">你正在进行<b style="color:#e8b45f;">` + name + `</b>操作,验证码:</p>` +
		`<p style="margin:0 0 18px;font-size:34px;letter-spacing:10px;font-weight:700;color:#5fd4e8;">` + code + `</p>` +
		`<p style="margin:0;font-size:12px;color:#8ba6b4;">10 分钟内有效,请勿泄露给任何人;若非本人操作,请忽略本邮件。</p>` +
		`</div>`
	return mailer.Send(ctx, cfg, target, subject, body)
}

// imagePreviews 取出 asset 服务的缩略图读取能力（不在 asset.Service 接口中，避免影响其他实现）。
func imagePreviews(svc asset.Service) interface {
	ImagePreview(context.Context, string, int) (string, []byte, error)
} {
	if v, ok := svc.(interface {
		ImagePreview(context.Context, string, int) (string, []byte, error)
	}); ok {
		return v
	}
	return nil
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

func (a assetFileWriter) SaveAsset(ctx context.Context, dir, name string, data []byte) (string, string, error) {
	// Generated media is immutable history.  Never overwrite an earlier image
	// or video that happens to use the same display name.
	items, err := a.svc.Upload(ctx, dir, []asset.UploadFile{{RelPath: name, Data: data}}, "rename")
	if err != nil {
		return "", "", err
	}
	if len(items) == 0 {
		return "", "", fmt.Errorf("save asset %s: empty upload result", name)
	}
	return items[0].ID, items[0].Name, nil
}

// Public API adapters keep module boundaries independent of the browser and
// provider protocols. The workflow engine retains its billing/queue adapters.
type publicVideoEngine struct{ module *workflow.Module }

func (a publicVideoEngine) Routes(ctx context.Context) ([]videoapi.Route, error) {
	routes, err := a.module.ExternalVideoRoutes(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]videoapi.Route, 0, len(routes))
	for _, route := range routes {
		out = append(out, videoapi.Route{Ref: route.Ref, Name: route.Name, Model: route.Model, Capabilities: route.Capabilities, PriceDescription: route.PriceDescription})
	}
	return out, nil
}

func (a publicVideoEngine) Prepare(ctx context.Context, ref string, req videoapi.Request) (videoapi.Prepared, error) {
	media := make([]workflow.ExternalVideoMedia, 0, len(req.Media))
	for _, item := range req.Media {
		media = append(media, workflow.ExternalVideoMedia{Type: item.Type, URL: item.URL, FileID: item.FileID})
	}
	prepared, err := a.module.PrepareExternalVideo(ctx, ref, workflow.ExternalVideoRequest{
		TaskID: req.TaskID, Model: req.Model, Prompt: req.Prompt, Duration: req.Duration,
		Resolution: req.Resolution, AspectRatio: req.AspectRatio, Mode: req.Mode,
		GenerateAudio: req.GenerateAudio, CameraMovement: req.CameraMovement, Media: media,
	})
	if err != nil {
		return videoapi.Prepared{}, publicVideoError(err)
	}
	return videoapi.Prepared{
		Billing: prepared.Billing, FrozenExecution: prepared.FrozenExecution,
		Release: prepared.Release,
		Run: func(ctx context.Context, state func(string)) (videoapi.Result, error) {
			result, err := prepared.Run(ctx, state)
			return videoapi.Result{AssetID: result.AssetID, Mime: result.Mime, Name: result.Name}, publicVideoError(err)
		},
	}, nil
}

func publicVideoError(err error) error {
	var public *workflow.ExternalVideoError
	if errors.As(err, &public) {
		return &videoapi.Error{Code: public.Code, Message: public.Message, Status: public.Status}
	}
	return err
}

type publicVideoUsers struct{ module *user.Module }

func (a publicVideoUsers) CheckUser(ctx context.Context, id int64) (ctxutil.User, error) {
	return a.module.ActiveAPIUser(ctx, id)
}

type publicVideoAssets struct{ svc asset.Service }

func (a publicVideoAssets) Upload(ctx context.Context, name, mime string, data []byte) (videoapi.Asset, error) {
	items, err := a.svc.Upload(ctx, "开放 API 素材", []asset.UploadFile{{RelPath: name, Data: data}}, "rename")
	if err != nil {
		return videoapi.Asset{}, err
	}
	if len(items) != 1 {
		return videoapi.Asset{}, fmt.Errorf("public video upload returned no asset")
	}
	return videoapi.Asset{ID: items[0].ID, Name: items[0].Name, Mime: mime}, nil
}

func (a publicVideoAssets) File(ctx context.Context, id string) (videoapi.Asset, []byte, error) {
	item, data, err := a.svc.File(ctx, id)
	if err != nil {
		return videoapi.Asset{}, nil, err
	}
	return videoapi.Asset{ID: item.ID, Name: item.Name, Mime: item.Mime}, data, nil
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

// 组装层转换智能助手所需的消费者接口，业务模块之间不互相依赖。
type agentEngine struct {
	module   *workflow.Module
	wallet   *wallet.Module
	ledger   billing.Service
	receipts interface {
		Receipt(context.Context, int64, string) (meter.Usage, error)
	}
	// previews 读取本人图片的缩略图（参考图 AI 匹配“同时识别图片”时使用）；为 nil 时不附图。
	previews interface {
		ImagePreview(context.Context, string, int) (string, []byte, error)
	}
}

// legacyWallet 只向兼容层暴露历史扣费是否存在，计费模块不依赖钱包模块。
type legacyWallet struct{ *wallet.Module }

func (a legacyWallet) LegacyCharge(ctx context.Context, uid int64, id string) (meter.Usage, bool, error) {
	rows, e := a.ChargeStates(ctx, uid, []string{id})
	if e != nil {
		return meter.Usage{}, false, e
	}
	row, ok := rows[id]
	return row.Usage, ok, nil
}

func (a agentEngine) AvailableBalance(ctx context.Context) (string, error) {
	u, _ := ctxutil.CurrentUser(ctx)
	return a.wallet.AvailableBalance(ctx, u.ID)
}

func (a agentEngine) Models(ctx context.Context) ([]chat.ModelInfo, error) {
	return a.module.AgentModels(ctx)
}
func (a agentEngine) Stream(ctx context.Context, ref string, req chat.Request, ceiling int64, emit func(chat.Event)) (chat.Result, error) {
	return a.module.AgentStream(ctx, ref, req, ceiling, emit)
}

// Generate 实现 agent.OneShotEngine：按素材编号读取本人 512px 缩略图（读不到的跳过），再走与对话相同的路由、使用记录与计费。
func (a agentEngine) Generate(ctx context.Context, ref, title string, req chat.Request, images []agent.MatchImage, ceiling int64) (chat.Result, int, error) {
	loaded := make([]workflow.AgentImage, 0, len(images))
	for _, item := range images {
		if a.previews == nil {
			break
		}
		mime, data, err := a.previews.ImagePreview(ctx, item.AssetID, 512)
		if err != nil || len(data) == 0 {
			continue
		}
		loaded = append(loaded, workflow.AgentImage{Name: item.Name, Mime: mime, Data: data})
	}
	if len(images) > 0 && len(loaded) == 0 {
		return chat.Result{}, 0, agent.ErrMatchImages
	}
	result, err := a.module.AgentGenerate(ctx, ref, title, req, loaded, ceiling)
	return result, len(loaded), err
}

// Estimate 实现 agent.OneShotEngine：只报价，不读取图片、不预留。
func (a agentEngine) Estimate(ctx context.Context, ref string, req chat.Request, images int) (agent.MatchEstimateDTO, error) {
	v, err := a.module.AgentEstimate(ctx, ref, req, images)
	return agent.MatchEstimateDTO{Known: v.Known, MaxMicros: v.MaxMicros, Personal: v.Personal, Free: v.Free}, err
}

func (a agentEngine) CheckCanvas(ctx context.Context, id string) (string, error) {
	return a.module.AgentCanvas(ctx, id)
}
func (a agentEngine) CanvasNames(ctx context.Context) (map[string]string, error) {
	return a.module.AgentCanvasNames(ctx)
}
func (a agentEngine) RecordTools(ctx context.Context, model string, names []string, status string) error {
	return a.module.AgentTools(ctx, model, names, status)
}

// CallBilling 实现 agent.BillingReader：只读组合本人使用记录摘要与钱包扣费状态（扣费编号 = "text_" + 使用记录编号）。
func (a agentEngine) CallBilling(ctx context.Context, usageIDs []string) (map[string]agent.CallBillingDTO, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok {
		return nil, errs.Unauthorized(10004, "未登录或会话已过期")
	}
	records, err := a.module.UsageSnapshots(ctx, usageIDs)
	if err != nil {
		return nil, err
	}
	chargeIDs := make([]string, 0, len(usageIDs))
	for _, id := range usageIDs {
		chargeIDs = append(chargeIDs, "text_"+id)
	}
	charges, err := a.wallet.ChargeStates(ctx, u.ID, chargeIDs)
	if err != nil {
		return nil, err
	}
	newRecords := map[string]billing.RecordDTO{}
	funds := map[string]wallet.FundsDTO{}
	if a.ledger != nil {
		newRecords, err = a.ledger.RecordsByID(ctx, u.ID, chargeIDs)
		if err != nil {
			return nil, err
		}
		ids := []string{}
		for _, r := range newRecords {
			if r.Settlement.Payer == "site" {
				ids = append(ids, r.FundingIDs...)
			}
		}
		funds, err = a.wallet.FundsSnapshots(ctx, u.ID, ids)
		if err != nil {
			return nil, err
		}
	}
	out := map[string]agent.CallBillingDTO{}
	for _, id := range usageIDs {
		dto := agent.CallBillingDTO{ChargeStatus: "none"}
		if r, found := records[id]; found {
			dto.RecordFound, dto.RecordStatus, dto.StartedAt, dto.FinishedAt = true, r.Status, r.StartedAt, r.FinishedAt
			if r.Usage != nil {
				dto.Billing = rating.PublicSettlement(r.Usage.Billing)
				dto.InputTokens, dto.OutputTokens = r.Usage.InputTokens, r.Usage.OutputTokens
				dto.CacheCreationTokens, dto.CacheReadTokens = r.Usage.CacheCreationTokens, r.Usage.CacheReadTokens
				dto.Protocol, dto.PricingMode, dto.InputPrice, dto.OutputPrice = r.Usage.Protocol, r.Usage.PricingMode, r.Usage.InputPrice, r.Usage.OutputPrice
			}
			dto.RecomputedMicros = yuanMicros(r.RecomputedCost)
		}
		if c, found := charges["text_"+id]; found {
			dto.ChargeID, dto.ChargeStatus = c.ID, c.Status
			dto.QuoteMicros = yuanMicros(c.Usage.EstimatedCost)
			if c.Status == "settled" {
				dto.ActualMicros = yuanMicros(c.Usage.ActualCost)
			}
			dto.RefundedMicros = yuanMicros(c.Usage.RefundedCost)
		}
		if record, found := newRecords["text_"+id]; found {
			dto.ChargeID = record.ID
			dto.ChargeStatus = "pending"
			dto.Billing = rating.PublicSettlement(&record.Settlement)
			if record.Settlement.Quote != nil {
				n := record.Settlement.Quote.ReservedMicros
				dto.QuoteMicros = &n
			}
			agentFundsProjection(&dto, record, funds)
		}
		if dto.RecordFound || dto.ChargeID != "" {
			out[id] = dto
		}
	}
	return out, nil
}

// agentFundsProjection 只汇总钱包已提交资金，不重新计算模型价格或假定计费文档状态就是扣款状态。
func agentFundsProjection(dto *agent.CallBillingDTO, r billing.RecordDTO, funds map[string]wallet.FundsDTO) {
	if r.Settlement.Payer != "site" {
		dto.ChargeStatus = "not_billed"
		return
	}
	complete, released := true, true
	debited, refunded := int64(0), int64(0)
	for _, id := range r.FundingIDs {
		f, ok := funds[id]
		if !ok {
			complete = false
			released = false
			continue
		}
		debited += f.DebitedMicros
		refunded += f.RefundedMicros
		complete = complete && (f.State == "settled" || f.State == "refunded" || f.State == "partially_refunded" || f.State == "released")
		released = released && f.State == "released"
	}
	if refunded > 0 {
		n := refunded
		dto.RefundedMicros = &n
	}
	if complete {
		n := debited - refunded
		dto.ActualMicros = &n
		dto.ChargeStatus = "settled"
		if refunded > 0 && debited == refunded {
			dto.ChargeStatus = "refunded"
		}
		if released {
			dto.ChargeStatus = "not_billed"
		}
	}
}

func (a agentEngine) WalletSummary(ctx context.Context) (agent.WalletSummaryDTO, error) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok {
		return agent.WalletSummaryDTO{}, errs.Unauthorized(10004, "未登录或会话已过期")
	}
	b, err := a.wallet.Summary(ctx, u.ID)
	return agent.WalletSummaryDTO{Balance: b.Balance, Available: b.Available, Held: b.Held}, err
}

// yuanMicros 把钱包与使用记录中的元（十进制字符串）换算为微元；空值或无法精确换算时返回 nil。
func yuanMicros(value string) *int64 {
	if value == "" {
		return nil
	}
	r, ok := new(big.Rat).SetString(value)
	if !ok {
		return nil
	}
	r.Mul(r, big.NewRat(1000000, 1))
	if !r.IsInt() || !r.Num().IsInt64() {
		return nil
	}
	v := r.Num().Int64()
	return &v
}

// adminContentReader 在组装层把各业务模块的用户数据聚合给管理后台。
// 管理员请求本身仍保留在外层 context,业务模块读取时使用目标用户的只读身份,
// 因此既复用现有按用户隔离的查询逻辑,又不把管理员身份泄漏为数据所有者。
type adminContentReader struct {
	workflow workflow.Service
	asset    asset.Service
	preset   preset.Service
}

func userReadContext(ctx context.Context, userID int64) context.Context {
	return ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: userID, Role: "user"})
}

func (r adminContentReader) UserContent(ctx context.Context, userID int64) (any, error) {
	readCtx := userReadContext(ctx, userID)
	workflowList, err := r.workflow.List(readCtx)
	if err != nil {
		return nil, fmt.Errorf("list user workflows: %w", err)
	}
	workflows := make([]workflow.WorkflowDetail, 0, len(workflowList))
	for _, item := range workflowList {
		detail, getErr := r.workflow.Get(readCtx, item.ID)
		if getErr != nil {
			return nil, fmt.Errorf("read user workflow %s: %w", item.ID, getErr)
		}
		workflows = append(workflows, detail)
	}

	prompts, err := r.preset.ListPrompts(readCtx, "", "")
	if err != nil {
		return nil, fmt.Errorf("list user prompts: %w", err)
	}
	characters, err := r.preset.ListCharacters(readCtx, nil)
	if err != nil {
		return nil, fmt.Errorf("list user characters: %w", err)
	}
	categories, err := r.preset.ListCharacterCategories(readCtx, "*")
	if err != nil {
		return nil, fmt.Errorf("list user character categories: %w", err)
	}
	relations, err := r.preset.ListRelations(readCtx, nil)
	if err != nil {
		return nil, fmt.Errorf("list user character relations: %w", err)
	}
	canvasImages, err := r.preset.ListCanvasImages(readCtx, "*")
	if err != nil {
		return nil, fmt.Errorf("list user canvas images: %w", err)
	}
	assetTree, err := r.asset.Tree(readCtx)
	if err != nil {
		return nil, fmt.Errorf("read user asset tree: %w", err)
	}
	assets, err := r.asset.List(readCtx, "*", "all", "", "")
	if err != nil {
		return nil, fmt.Errorf("list user assets: %w", err)
	}

	return map[string]any{
		"workflows":           workflows,
		"prompts":             prompts,
		"characters":          characters,
		"characterCategories": categories,
		"relations":           relations,
		"canvasImages":        canvasImages,
		"assetTree":           assetTree,
		"assets":              assets,
	}, nil
}

func (r adminContentReader) UserAsset(ctx context.Context, userID int64, assetID string) (admin.UserAssetFile, error) {
	dto, data, err := r.asset.File(userReadContext(ctx, userID), assetID)
	if err != nil {
		return admin.UserAssetFile{}, err
	}
	return admin.UserAssetFile{Name: dto.Name, Mime: dto.Mime, UpdatedAt: dto.UpdatedAt, Data: data}, nil
}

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
			Role: item.Role, Status: item.Status, CreatedAt: item.CreatedAt, InviteCode: item.InviteCode, InvitedBy: item.InvitedBy,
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
	if err := cfg.ValidateBrowserOrigins(); err != nil {
		log.Fatal(err)
	}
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
		if err := database.MigrateThrough(context.Background(), pool, "migrations", "0005c_add_user_referral"); err != nil {
			log.Fatal(err)
		}
		logger.Info("已连接 PostgreSQL,用户基础迁移完成")
	} else {
		logger.Info("未配置 DATABASE_URL,使用 JSON 文件持久化")
	}

	mailMod, err := mailsettings.New(cfg.UserData, mailer.Config{
		Host: cfg.SMTP.Host, Port: cfg.SMTP.Port, User: cfg.SMTP.User, Pass: cfg.SMTP.Pass, FromName: cfg.SMTP.FromName,
	})
	if err != nil {
		log.Fatal(err)
	}
	var codeSender user.CodeSender = emailCodeSender{settings: mailMod}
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
	var assetMod *asset.Module
	switch cfg.AssetStorage {
	case "local":
		assetMod, err = asset.New(cfg.AssetData, pool, legacyOwnerID)
	case "oss":
		var objects objectstore.Store
		objects, err = objectstore.New(cfg.OSS)
		if err == nil {
			assetMod, err = asset.NewWithObjectStore(cfg.AssetData, pool, objects, legacyOwnerID)
		}
	default:
		err = fmt.Errorf("ASSET_STORAGE must be local or oss")
	}
	if err != nil {
		log.Fatal(err)
	}
	presetMod, err := preset.New(cfg.PresetData, pool)
	if err != nil {
		log.Fatal(err)
	}
	// workflow 的节点附件/媒体产物/角色卡均经消费者接口注入,workflow 不 import asset 与 preset
	videoResolver, err := netguard.NewHTTPSResolver(cfg.VideoDNSOverHTTPS)
	if err != nil {
		log.Fatal(err)
	}
	workflowMod, err := workflow.New(cfg.WorkflowData, platforms, videoPlatforms, videoResolver, logger, pool,
		assetFileReader{svc: assetMod.Service()}, assetFileWriter{svc: assetMod.Service()},
		characterCardReader{svc: presetMod.Service()}, workflow.RunLimitsDTO{PerUser: cfg.WorkflowUserConcurrency, PerProvider: cfg.WorkflowProviderConcurrency}, legacyOwnerID)
	if err != nil {
		log.Fatal(err)
	}
	if err := workflowMod.ConfigureBrowserHost(cfg.BrowserHostSocket, cfg.BrowserHostOrigin, cfg.AdminOrigin); err != nil {
		log.Fatal(err)
	}
	remoteMod := remote.New(logger, remote.Config{
		KnownHosts: cfg.Remote.KnownHosts, AllowPrivate: cfg.Remote.AllowPrivate,
		InsecureHostKey: cfg.Remote.InsecureHostKey,
	})
	defer remoteMod.Service().Close()
	workflowMod.SetUserValidator(userMod.RequireExistingUser)
	workflowMod.SetBatchUserValidator(userMod.ActiveAPIUser)
	walletMod, err := wallet.New(cfg.UserData, pool, userMod.RequireExistingUser, workflowMod.ResumableImageCharge)
	if err != nil {
		log.Fatal(err)
	}
	billingMod, err := billing.New(cfg.WorkflowData, pool, walletMod, workflowMod, logger)
	if err != nil {
		log.Fatal(err)
	}
	if err = billingMod.Service().Recover(context.Background()); err != nil {
		logger.Error("恢复本地计费动作待核对", "error", err)
	}
	billingRuntime := billingMod.Runtime(legacyWallet{walletMod})
	workflowMod.SetRetailPricing(billingMod.Service())
	workflowMod.SetBilling(billingRuntime)
	workflowMod.SetTextMaxOutputTokens(cfg.AIMaxOutputTokens)
	agentMod, err := agent.New(cfg.WorkflowData, pool, agentEngine{module: workflowMod, wallet: walletMod, ledger: billingMod.Service(), receipts: billingRuntime, previews: imagePreviews(assetMod.Service())})
	if err != nil {
		logger.Error("初始化智能助手失败", "error", err)
		os.Exit(1)
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := workflowMod.CloseImageDeliveries(ctx); err != nil {
			logger.Error("close image deliveries", "err", err)
		}
	}()
	videoAPIMod, err := videoapi.New(filepath.Join(cfg.WorkflowData, "video-api"), pool,
		publicVideoEngine{module: workflowMod}, publicVideoUsers{module: userMod},
		publicVideoAssets{svc: assetMod.Service()}, logger)
	if err != nil {
		log.Fatal(err)
	}
	defer func() {
		closeCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := videoAPIMod.Close(closeCtx); err != nil {
			logger.Error("close public video API", "err", err)
		}
	}()
	adminMod := admin.New(adminUserManager{svc: userMod.Service()}, walletMod)
	adminMod.SetContentReader(adminContentReader{
		workflow: workflowMod.Service(),
		asset:    assetMod.Service(), preset: presetMod.Service(),
	})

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
	workflowMod.RegisterRoutes(protected)
	workflowMod.RegisterAdminRoutes(protected)
	agentMod.RegisterRoutes(protected)
	workflowMod.RegisterPublicMediaRoutes(mux)
	workflowMod.RegisterBrowserWorkerRoutes(mux)
	assetMod.RegisterRoutes(protected)
	presetMod.RegisterRoutes(protected)
	remoteMod.RegisterRoutes(protected)
	adminMod.RegisterRoutes(protected)
	mailMod.RegisterRoutes(protected)
	walletMod.RegisterRoutes(protected)
	billingMod.RegisterRoutes(protected)
	videoAPIMod.RegisterRoutes(mux, protected)
	videoAPIMod.RegisterUserRoutes(protected)
	// The administrator's user viewer reuses the ordinary user handlers with a
	// target-user context. It is mounted separately so the explicit read-only
	// whitelist in admin.RegisterUserViewRoutes remains in force.
	viewData := http.NewServeMux()
	userMod.RegisterRoutes(viewData)
	workflowMod.RegisterRoutes(viewData)
	agentMod.RegisterRoutes(viewData)
	assetMod.RegisterRoutes(viewData)
	presetMod.RegisterRoutes(viewData)
	walletMod.RegisterRoutes(viewData)
	admin.RegisterUserViewRoutes(protected, viewData, userMod.RequireExistingUser)
	admin.RegisterViewSessions(mux, protected, viewData, userMod.RequireExistingUser, userMod.ValidateSessionHash, cfg.PublicOrigin, cfg.CookieSecure)
	protectedHandler := middleware.RequireAuth(protected)
	adminHandler := middleware.RequireAdmin(protected)
	mux.Handle("/api/wallet", protectedHandler)
	mux.Handle("/api/wallet/", protectedHandler)
	mux.Handle("/api/workflows", protectedHandler)
	mux.Handle("/api/agent/", protectedHandler)
	mux.Handle("/api/billing/", protectedHandler)
	mux.Handle("/api/workflows/", protectedHandler)
	mux.Handle("/api/assets", protectedHandler)
	mux.Handle("/api/assets/", protectedHandler)
	mux.Handle("/api/remote/", protectedHandler)
	mux.Handle("/api/presets/", protectedHandler)
	mux.Handle("/api/video-api/", protectedHandler)
	mux.Handle("/api/admin/", adminHandler)

	trustedProxies, err := clientip.ParseTrusted(cfg.TrustedProxyCIDRs)
	if err != nil {
		log.Fatal(err)
	}
	handler := middleware.Chain(mux,
		clientip.Middleware(trustedProxies),
		middleware.RequestLog(logger),
		middleware.Recover(logger),
		middleware.SecurityHeaders,
		middleware.AdminBoundary(cfg.AdminOrigin),
		middleware.CORS(cfg.CORSOrigins),
		middleware.Auth(userMod.Service()), // 解析会话 Cookie / Bearer 令牌,把当前用户写入 ctx
	)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	workflowMod.StartCatalogSync(ctx)
	workflowMod.StartBrowserHost(ctx)
	assetMod.StartObjectMaintenance(ctx, logger)
	walletMod.StartChangeFeed(ctx, logger)
	billingMod.StartRecovery(ctx)
	videoAPIMod.Start(ctx)

	if err := server.New(cfg.BindHost, cfg.Port, handler, logger).Run(ctx); err != nil {
		log.Fatal(err)
	}
}
