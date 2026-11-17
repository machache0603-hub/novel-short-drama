package app

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/rating"
)

type ExternalVideoRequest = domain.ExternalVideoRequest
type ExternalVideoMedia = domain.ExternalVideoMedia
type ExternalVideoRoute = domain.ExternalVideoRoute
type ExternalVideoPrepared = domain.ExternalVideoPrepared
type ExternalVideoResult = domain.ExternalVideoResult
type ExternalVideoError = domain.ExternalVideoError

func externalVideoInvalid(message string) error {
	return &ExternalVideoError{Code: "invalid_request", Message: message, Status: 400}
}
func externalVideoUnavailable(message string) error {
	return &ExternalVideoError{Code: "model_unavailable", Message: message, Status: 503}
}

type externalVideoMode struct {
	Mode            string   `json:"mode"`
	DurationMin     int      `json:"duration_min"`
	DurationMax     int      `json:"duration_max"`
	DurationDefault int      `json:"duration_default"`
	DurationOptions []int    `json:"duration_options,omitempty"`
	PromptMax       int      `json:"prompt_max,omitempty"`
	Resolutions     []string `json:"resolutions"`
	AspectRatios    []string `json:"aspect_ratios"`
	ImageMin        int      `json:"image_min"`
	ImageMax        int      `json:"image_max"`
	VideoMax        int      `json:"video_max"`
	AudioMax        int      `json:"audio_max"`
	TotalMediaMax   int      `json:"total_media_max,omitempty"`
	GenerateAudio   bool     `json:"generate_audio"`
	CameraMovements []string `json:"camera_movements,omitempty"`
}

type externalVideoFactory func(routeTarget, string) videoGenerator

// These methods intentionally do not use the workflow Service interface:
// external jobs have their own durable lifecycle and never create canvas nodes.
func (m *Module) ExternalVideoRoutes(ctx context.Context) ([]ExternalVideoRoute, error) {
	return m.svc.externalVideoRoutes(ctx)
}

func (m *Module) PrepareExternalVideo(ctx context.Context, ref string, req ExternalVideoRequest) (ExternalVideoPrepared, error) {
	return m.svc.prepareExternalVideo(ctx, ref, req, nil)
}

func (s *service) externalVideoGenerator(p routeTarget, model string, factory externalVideoFactory) videoGenerator {
	if factory != nil {
		return factory(p, model)
	}
	return routeVideoGenerator(p, model, s.videoModels.resolver)
}

func externalVideoPrice(p routeTarget) error {
	if p.Price == nil {
		return fmt.Errorf("此模型未配置本站售价，暂不能通过开放 API 调用")
	}
	return p.Price.Validate(p.Price.Mode)
}

func (s *service) externalVideoRoutes(ctx context.Context) ([]ExternalVideoRoute, error) {
	if _, err := workflowUser(ctx); err != nil {
		return nil, err
	}
	out := []ExternalVideoRoute{}
	if s.routes == nil || s.videoModels == nil {
		return out, nil
	}
	for _, g := range s.routes.List() {
		if g.Kind != "video" || !g.Enabled || !strings.Contains(strings.ToLower(g.Model), "seedance") {
			continue
		}
		_, targets := s.routeCandidates("video", g.Model)
		if s.retailPricing != nil {
			a := &routeAdmission{group: g, targets: targets}
			if e := s.freezeRetailAdmission(ctx, a); e != nil {
				return nil, e
			}
			targets = a.targets
		}
		seen := map[string]bool{}
		modes := []externalVideoMode{}
		for _, p := range targets {
			if externalVideoPrice(p) != nil {
				continue
			}
			gen := s.externalVideoGenerator(p, g.Model, nil)
			if videoConfigError(ctx, gen) != nil {
				continue
			}
			capable, ok := gen.(interface {
				Modes() ([]contract.VideoModeDTO, string)
			})
			if !ok {
				continue
			}
			available, _ := capable.Modes()
			for _, mode := range available {
				if !slices.Contains([]string{"text", "omni", "first", "frames"}, mode.ID) {
					continue
				}
				public := externalMode(mode)
				raw, _ := json.Marshal(public)
				if !seen[string(raw)] {
					seen[string(raw)] = true
					modes = append(modes, public)
				}
			}
		}
		if len(modes) == 0 {
			continue
		}
		caps, _ := json.Marshal(struct {
			Modes              []externalVideoMode `json:"modes"`
			ImageMaxBytes      int                 `json:"image_max_bytes"`
			AudioMaxBytes      int                 `json:"audio_max_bytes"`
			VideoMaxBytes      int                 `json:"video_max_bytes"`
			TotalMediaMaxBytes int                 `json:"total_media_max_bytes"`
		}{modes, externalImageLimit, externalAudioLimit, externalVideoLimit, externalTotalMediaLimit})
		prices := make([]*modelPrice, 0, len(targets))
		for _, t := range targets {
			prices = append(prices, t.Price)
		}
		out = append(out, ExternalVideoRoute{Ref: "route-video:" + g.Model, Name: g.Name, Model: g.Model, Capabilities: caps, PriceDescription: s.retailDescription(ctx, "route-video:"+g.Model, "video", prices)})
	}
	return out, nil
}

func externalMode(m contract.VideoModeDTO) externalVideoMode {
	def := m.DurationDefault
	if def == 0 {
		def = 5
	}
	return externalVideoMode{
		Mode: m.ID, DurationMin: m.DurationMin, DurationMax: m.DurationMax, DurationDefault: def,
		DurationOptions: m.DurationOptions, PromptMax: m.PromptMax, Resolutions: m.Resolutions,
		AspectRatios: m.AspectRatios, ImageMin: m.ImageMin, ImageMax: m.ImageMax,
		VideoMax: m.VideoMax, AudioMax: m.AudioMax, TotalMediaMax: m.TotalMediaMax,
		GenerateAudio: m.GenerateAudio, CameraMovements: m.CameraMovements,
	}
}

var externalVideoIDPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,96}$`)

func (s *service) prepareExternalVideo(ctx context.Context, ref string, input ExternalVideoRequest, factory externalVideoFactory) (ExternalVideoPrepared, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return ExternalVideoPrepared{}, err
	}
	if !externalVideoIDPattern.MatchString(input.TaskID) {
		return ExternalVideoPrepared{}, externalVideoInvalid("开放 API 任务编号不合法")
	}
	model, ok := routeModel(ref, "video")
	if !ok || !strings.Contains(strings.ToLower(model), "seedance") {
		return ExternalVideoPrepared{}, externalVideoInvalid("开放 API 只支持已发布的 Seedance 模型分组")
	}
	if s.routes == nil || s.videoModels == nil || s.billing == nil || s.assetSink == nil {
		return ExternalVideoPrepared{}, externalVideoUnavailable("视频生成、资产或计费服务尚未配置")
	}
	input.Media = slices.Clone(input.Media)
	if input.GenerateAudio != nil {
		value := *input.GenerateAudio
		input.GenerateAudio = &value
	}
	req, err := externalVideoRequest(input)
	if err != nil {
		return ExternalVideoPrepared{}, externalVideoInvalid(err.Error())
	}
	admission, err := s.admitRouteRef(ctx, "video", ref)
	if err != nil {
		return ExternalVideoPrepared{}, externalVideoUnavailable("视频模型分组已停用或当前没有可用渠道")
	}
	if admission == nil {
		return ExternalVideoPrepared{}, externalVideoUnavailable("开放 API 仅支持平台路由分组")
	}
	keep := false
	defer func() {
		if !keep {
			admission.release()
		}
	}()
	// Keep only channels that can represent every requested field. A channel
	// change must never silently drop media or an explicit model option.
	validTargets := []routeTarget{}
	var validationErr error
	for _, p := range admission.targets {
		candidate, e := s.externalVideoValidate(ctx, p, model, req, input, factory)
		if e != nil {
			validationErr = e
			continue
		}
		if len(validTargets) == 0 {
			req = candidate // Freeze defaults from the first compatible channel.
		}
		validTargets = append(validTargets, p)
	}
	if len(validTargets) == 0 {
		if validationErr == nil {
			validationErr = fmt.Errorf("当前模型没有可用的视频渠道")
		}
		return ExternalVideoPrepared{}, externalVideoInvalid(validationErr.Error())
	}
	admission.targets = validTargets
	// Authenticate file references before accepting a job, then read again at
	// execution so queued work cannot use a deleted or transferred asset.
	fileBytes := 0
	for _, media := range input.Media {
		if media.FileID == "" {
			continue
		}
		if s.assets == nil {
			return ExternalVideoPrepared{}, externalVideoUnavailable("素材服务未配置")
		}
		file, e := s.assets.ReadAsset(ctx, media.FileID)
		if e != nil {
			return ExternalVideoPrepared{}, externalVideoInvalid("参考文件不存在或无权访问")
		}
		if _, e = externalValidateMedia(media.Type, file.Data); e != nil {
			return ExternalVideoPrepared{}, externalVideoInvalid(e.Error())
		}
		fileBytes += len(file.Data)
		if fileBytes > externalTotalMediaLimit {
			return ExternalVideoPrepared{}, externalVideoInvalid("本次参考素材总大小不能超过 250MB")
		}
	}
	trace, err := s.beginUsage(ctx, "video", "开放 API · "+input.TaskID, input.Model, "", input.TaskID, input.TaskID)
	if err != nil {
		return ExternalVideoPrepared{}, err
	}
	acceptedQuote, err := quoteUsage(rating.WithOperation(ctx, input.TaskID), input.TaskID, admission.targets[0].Price, videoSpecification(req.Params), -1, -1, int64(req.Params.DurationSec)*1000)
	if err != nil {
		return ExternalVideoPrepared{}, err
	}
	if err = s.authorizeLegacyQuote(ctx, &acceptedQuote, admission, -1, -1, int64(req.Params.DurationSec)*1000); err != nil {
		return ExternalVideoPrepared{}, err
	}
	frozenExecution, err := json.Marshal(admission.targets)
	if err != nil {
		return ExternalVideoPrepared{}, err
	}
	var once sync.Once
	var lifecycle atomic.Int32 // 0 prepared, 1 running, 2 released
	release := func() {
		if lifecycle.CompareAndSwap(0, 2) {
			once.Do(admission.release)
			trace.finish("cancelled", fmt.Errorf("开放 API 任务未启动"), nil, false)
		}
	}
	run := func(runCtx context.Context, state func(string)) (result ExternalVideoResult, runErr error) {
		if !lifecycle.CompareAndSwap(0, 1) {
			return result, fmt.Errorf("同一任务禁止重复执行")
		}
		defer func() {
			lifecycle.Store(2)
			once.Do(admission.release)
		}()
		current, valid := ctxutil.CurrentUser(runCtx)
		if !valid || current.ID != u.ID {
			runErr = fmt.Errorf("任务所属用户不匹配")
			trace.finish("failed", runErr, nil, false)
			return
		}
		runCtx = withUsage(withAdmission(runCtx, admission), trace)
		runCtx = withBillingQuote(runCtx, acceptedQuote)
		return s.runExternalVideo(runCtx, input, req, admission, trace, factory, state)
	}
	keep = true
	return ExternalVideoPrepared{Run: run, Release: release, Billing: acceptedQuote.Billing, FrozenExecution: frozenExecution}, nil
}

func externalVideoRequest(input ExternalVideoRequest) (videoRequest, error) {
	req := videoRequest{Prompt: strings.TrimSpace(input.Prompt), Params: videoParams{
		Mode: input.Mode, DurationSec: input.Duration, Resolution: input.Resolution, AspectRatio: input.AspectRatio,
		GenerateAudio: input.GenerateAudio, CameraMovement: input.CameraMovement,
	}}
	if req.Prompt == "" || utf8.RuneCountInString(req.Prompt) > 200000 || input.Duration < 0 || len(input.Media) > 50 {
		return req, fmt.Errorf("提示词、时长或参考素材数量不合法")
	}
	seen := map[string]bool{}
	for i, media := range input.Media {
		if media.URL == "" == (media.FileID == "") {
			return req, fmt.Errorf("每项参考素材必须且只能指定 url 或 file_id")
		}
		if media.URL != "" {
			if _, err := externalMediaURL(media.URL); err != nil {
				return req, err
			}
		}
		if media.FileID != "" && !externalVideoIDPattern.MatchString(media.FileID) {
			return req, fmt.Errorf("参考文件编号不合法")
		}
		identity := media.Type + ":" + media.URL + ":" + media.FileID
		if seen[identity] {
			return req, fmt.Errorf("请勿重复传入同一参考素材")
		}
		seen[identity] = true
		item := contract.MediaInputDTO{AssetID: fmt.Sprintf("external_%d", i)}
		switch media.Type {
		case "reference_image":
			req.Images = append(req.Images, item)
		case "first_frame":
			if req.Params.FirstFrameAssetID != "" {
				return req, fmt.Errorf("只能提供一张首帧")
			}
			req.Params.FirstFrameAssetID = item.AssetID
			req.Images = append(req.Images, item)
		case "last_frame":
			if req.Params.LastFrameAssetID != "" {
				return req, fmt.Errorf("只能提供一张尾帧")
			}
			req.Params.LastFrameAssetID = item.AssetID
			req.Images = append(req.Images, item)
		case "reference_audio":
			req.Audios = append(req.Audios, item)
		case "reference_video":
			req.Videos = append(req.Videos, item)
		default:
			return req, fmt.Errorf("不支持的参考素材类型")
		}
	}
	frameCount := 0
	if req.Params.FirstFrameAssetID != "" {
		frameCount++
	}
	if req.Params.LastFrameAssetID != "" {
		frameCount++
		if req.Params.FirstFrameAssetID == "" {
			return req, fmt.Errorf("尾帧必须与首帧一起提供")
		}
	}
	if frameCount > 0 && (len(req.Images) != frameCount || len(req.Videos)+len(req.Audios) > 0) {
		return req, fmt.Errorf("首尾帧不能与参考图片、视频或音频混用")
	}
	inferred := "text"
	if len(input.Media) > 0 {
		inferred = "omni"
	}
	if frameCount == 1 {
		inferred = "first"
	} else if frameCount == 2 {
		inferred = "frames"
	}
	if req.Params.Mode == "" {
		req.Params.Mode = inferred
	}
	if req.Params.Mode != inferred && !(req.Params.Mode == "omni" && inferred == "text") {
		return req, fmt.Errorf("生成模式与参考素材不一致")
	}
	return req, nil
}

func (s *service) externalVideoValidate(ctx context.Context, p routeTarget, model string, req videoRequest, input ExternalVideoRequest, factory externalVideoFactory) (videoRequest, error) {
	if err := externalVideoPrice(p); err != nil {
		return req, err
	}
	if !slices.Contains([]string{seedance.Protocol, videotasks.Protocol, miaowu.Protocol, yihong.Protocol}, p.Protocol) {
		return req, fmt.Errorf("该 Seedance 接口尚未支持开放调用")
	}
	gen := s.externalVideoGenerator(p, model, factory)
	if err := videoConfigError(ctx, gen); err != nil {
		return req, err
	}
	capable, ok := gen.(interface {
		Modes() ([]contract.VideoModeDTO, string)
	})
	if !ok {
		return req, fmt.Errorf("此模型未提供参数规范")
	}
	modes, _ := capable.Modes()
	index := slices.IndexFunc(modes, func(m contract.VideoModeDTO) bool { return m.ID == req.Params.Mode })
	if index < 0 {
		return req, fmt.Errorf("此模型不支持 %s 模式", req.Params.Mode)
	}
	mode := modes[index]
	if req.Params.DurationSec == 0 {
		req.Params.DurationSec = externalMode(mode).DurationDefault
	}
	if req.Params.Resolution == "" && len(mode.Resolutions) > 0 {
		req.Params.Resolution = mode.Resolutions[0]
		// The legacy native Seedance drivers document 720p as their default.
		if (p.Protocol == seedance.Protocol || p.Protocol == videotasks.Protocol) && slices.Contains(mode.Resolutions, "720p") {
			req.Params.Resolution = "720p"
		}
	}
	if req.Params.AspectRatio == "" && len(mode.AspectRatios) > 0 {
		req.Params.AspectRatio = mode.AspectRatios[0]
	}
	if req.Params.GenerateAudio != nil && !mode.GenerateAudio {
		return req, fmt.Errorf("此模型不支持声音开关")
	}
	if req.Params.CameraMovement != "" && !slices.Contains(mode.CameraMovements, req.Params.CameraMovement) {
		return req, fmt.Errorf("此模型不支持指定运镜")
	}
	if mode.PromptMax > 0 && utf8.RuneCountInString(req.Prompt) > mode.PromptMax {
		return req, fmt.Errorf("此模型提示词最多 %d 字", mode.PromptMax)
	}
	if len(req.Images) < mode.ImageMin || len(req.Images) > mode.ImageMax || len(req.Audios) > mode.AudioMax || len(req.Videos) > mode.VideoMax || mode.TotalMediaMax > 0 && len(input.Media) > mode.TotalMediaMax {
		return req, fmt.Errorf("当前模式允许图片 %d～%d 张、视频至多 %d 段、音频至多 %d 段", mode.ImageMin, mode.ImageMax, mode.VideoMax, mode.AudioMax)
	}
	if (p.Protocol == seedance.Protocol || p.Protocol == videotasks.Protocol) && !strings.Contains(model, "2.5") && len(req.Audios) > 0 && len(req.Images)+len(req.Videos) == 0 {
		return req, fmt.Errorf("此 Seedance 模型的音频参考须同时提供图片或视频")
	}
	if len(input.Media) > 0 && p.Protocol != yihong.Protocol {
		if _, err := externalMediaURL(p.PublicBase); err != nil || s.videoLinks == nil {
			return req, fmt.Errorf("管理员尚未配置本站公网素材地址")
		}
	}
	if checker, ok := gen.(interface {
		ValidateParams(context.Context, videoParams) error
	}); ok {
		if err := checker.ValidateParams(ctx, req.Params); err != nil {
			return req, err
		}
	}
	if len(p.Price.ResolutionPrices) > 0 && p.Price.ResolutionPrices[req.Params.Resolution] == "" {
		return req, fmt.Errorf("尚未配置此分辨率的本站价格")
	}
	return req, nil
}

func (s *service) runExternalVideo(ctx context.Context, input ExternalVideoRequest, request videoRequest, admission *routeAdmission, trace *usageTrace, factory externalVideoFactory, state func(string)) (result ExternalVideoResult, err error) {
	u, _ := ctxutil.CurrentUser(ctx)
	var usage *meter.Usage
	billed := false
	submissionStarted := false
	defer func() {
		if recover() != nil {
			err = fmt.Errorf("开放 API 视频执行异常，请联系管理员核对任务")
		}
		// A local wait/download/storage failure after remote acceptance cannot
		// prove generation failed. Keep the upstream identity in private logs,
		// while the public task explicitly discourages another paid submission.
		interrupted := err != nil && submissionStarted && usage != nil &&
			usage.Status != "failed" && usage.Status != "cancelled" && usage.Status != "expired"
		if billed {
			usage = s.finishGenerationBilling(ctx, u.ID, input.TaskID, usage, err != nil)
		}
		trace.finish(usageOutcome(err), err, usage, billed)
		if interrupted {
			err = &ExternalVideoError{Code: "task_interrupted", Message: "上游提交或生成结果待核对，请勿重复提交", Status: 502}
		}
	}()
	release, err := s.slots.acquire(ctx, u.ID, "")
	if err != nil {
		return result, err
	}
	defer release()
	trace.running()
	if state != nil {
		state("in_progress")
	}
	ctx = rating.WithOperation(ctx, input.TaskID)
	initialQuote, quoteErr := quoteUsage(ctx, input.TaskID, admission.targets[0].Price, videoSpecification(request.Params), -1, -1, int64(request.Params.DurationSec)*1000)
	if quoteErr != nil {
		return result, quoteErr
	}
	if accepted, ok := ctx.Value(billingQuoteKey{}).(*rating.Settlement); ok && accepted != nil {
		initialQuote.Billing = accepted
		if accepted.Quote != nil && accepted.Quote.EstimateKnown {
			initialQuote.EstimatedCost = rating.Yuan(accepted.Quote.EstimatedMicros)
		}
	}
	ctx = withBillingQuote(ctx, initialQuote)
	if initialQuote.EstimatedCost != "" || initialQuote.Billing != nil && initialQuote.Billing.Quote != nil {
		quoted, ok := s.billing.(interface {
			BeginQuoted(context.Context, int64, string, string, meter.Usage) error
		})
		if !ok {
			return result, fmt.Errorf("开放 API 计费预留服务尚未配置")
		}
		err = quoted.BeginQuoted(ctx, u.ID, input.TaskID, "开放 API · "+input.Model, initialQuote)
	} else {
		// Token-priced requests have no trustworthy estimate until the provider
		// returns real usage; retain the existing conservative unknown hold.
		err = s.billing.Begin(ctx, u.ID, input.TaskID, "开放 API · "+input.Model)
	}
	if err != nil {
		return result, err
	}
	billed = true
	usage = &initialQuote
	trace.receipt(initialQuote)
	ctx = meter.WithObserver(ctx, func(receipt meter.Usage) error {
		trace.receipt(receipt)
		if usage == nil {
			usage = &meter.Usage{}
		}
		if receipt.TaskID != "" {
			usage.TaskID = receipt.TaskID
		}
		usage.Status = receipt.Status
		usage.CopyPricing(receipt)
		if receipt.EstimatedCost != "" {
			usage.EstimatedCost = receipt.EstimatedCost
		}
		if receipt.Tokens != nil {
			usage.Tokens = receipt.Tokens
		}
		if receipt.Settled {
			usage.Settled, usage.ActualCost = true, receipt.ActualCost
		}
		chargeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		return s.billing.Observe(chargeCtx, u.ID, input.TaskID, receipt)
	})
	request, err = s.externalVideoMedia(ctx, input, request)
	if err != nil {
		return result, err
	}
	var output mediaOutput
	err = s.executeRoute(ctx, "video", admission.group.Model, func(attempt context.Context, p routeTarget) (invokeErr error) {
		defer func() {
			if recover() != nil {
				invokeErr = fmt.Errorf("开放 API 视频执行异常，请联系管理员核对任务")
			}
		}()
		mediaRequest, e := s.externalVideoAttemptMedia(attempt, p, request)
		if e != nil {
			return e
		}
		quote, quoteErr := quoteUsage(attempt, input.TaskID, p.Price, videoSpecification(request.Params), -1, -1, int64(request.Params.DurationSec)*1000)
		if quoteErr != nil {
			return quoteErr
		}
		if p.Price.Plan != nil && !p.Price.Plan.Legacy {
			quote = initialQuote
		}
		if quote.EstimatedCost != "" {
			reserve, ok := s.billing.(interface {
				Reserve(context.Context, int64, string, meter.Usage) error
			})
			if !ok {
				return fmt.Errorf("开放 API 计费预留服务尚未配置")
			}
			if e = reserve.Reserve(attempt, u.ID, input.TaskID, quote); e != nil {
				return e
			}
		}
		if e = meter.Observe(attempt, quote); e != nil {
			return e
		}
		attempt = withBillingQuote(attempt, quote)
		// Native receipts may omit dimensions. Supply the accepted request's
		// pricing coordinates before the route applies its local price.
		generationCtx := meter.WithObserver(attempt, func(receipt meter.Usage) error {
			receipt = billingUsage(attempt, receipt)
			if request.Params.DurationSec > 0 {
				value := int64(request.Params.DurationSec) * 1000
				receipt.DurationMS = &value
			}
			if receipt.DurationSec == 0 {
				receipt.DurationSec = request.Params.DurationSec
			}
			if receipt.Resolution == "" {
				receipt.Resolution = request.Params.Resolution
			}
			return meter.Observe(attempt, receipt)
		})
		submissionStarted = true
		output, _, e = s.externalVideoGenerator(p, admission.group.Model, factory).GenerateVideo(generationCtx, mediaRequest)
		return e
	})
	if err != nil {
		return result, err
	}
	if len(output.Data) == 0 || !strings.HasPrefix(output.Mime, "video/") {
		return result, fmt.Errorf("上游未返回可保存的视频")
	}
	name := input.TaskID + ".mp4"
	if output.Mime == "video/webm" {
		name = input.TaskID + ".webm"
	}
	result.AssetID, result.Name, err = s.assetSink.SaveAsset(ctx, "工作流产物", name, output.Data)
	result.Mime = output.Mime
	return result, err
}
