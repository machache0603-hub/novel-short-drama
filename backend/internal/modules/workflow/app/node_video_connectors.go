package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"
)

func canvasNodeVideoParams(node NodeDTO) (VideoParamsDTO, error) {
	params := VideoParamsDTO{}
	if node.Video != nil {
		params = *node.Video
	}
	if params.Mode == "" {
		params.Mode = "text"
	}
	if params.DurationSec == 0 {
		params.DurationSec = 5
	}
	if params.AspectRatio == "" {
		params.AspectRatio = "16:9"
	}
	if !slices.Contains([]string{"text", "omni"}, params.Mode) || params.DurationSec < 1 || params.DurationSec > 15 || !slices.Contains([]string{"auto", "16:9", "9:16", "1:1", "4:3", "3:4"}, params.AspectRatio) || params.Resolution != "" || params.Seed != nil || params.GenerateAudio != nil || params.CameraMovement != "" || params.FirstFrameAssetID != "" || params.LastFrameAssetID != "" {
		return VideoParamsDTO{}, canvasError("画布协议支持 1～15 秒文生视频和全能参考；不支持所选扩展参数或首尾帧模式")
	}
	return params, nil
}

func preparedCanvasVideoContent(params VideoParamsDTO, req contract.RequestDTO) ([]domain.CanvasVideoReference, string, error) {
	refs, err := canvasReferences(req)
	if err != nil {
		return nil, "", err
	}
	if len(refs) > 0 && params.Mode != "omni" {
		return nil, "", canvasError("请将画布协议模式切换为全能参考后发送素材")
	}
	prompt := strings.TrimSpace(contract.BuildInstruction(req.Instructions, req.Prompt, req.ReferenceText))
	if strings.TrimSpace(req.Input) != "" {
		if prompt != "" {
			prompt += "\n\n"
		}
		prompt += req.Input
	}
	if prompt == "" || len(utf16.Encode([]rune(prompt))) > 4000 {
		return nil, "", canvasError("画布协议提示词须为 1～4000 字符")
	}
	for _, match := range canvasPromptReference.FindAllStringSubmatch(prompt, -1) {
		n, parseErr := strconv.Atoi(match[1])
		if parseErr != nil || n < 1 || n > len(refs) {
			return nil, "", canvasError("提示词引用的参考素材序号无效")
		}
	}
	prompt = canvasPromptReference.ReplaceAllStringFunc(prompt, func(token string) string {
		match := canvasPromptReference.FindStringSubmatch(token)
		index, _ := strconv.Atoi(match[1])
		return fmt.Sprintf("{{ref %d}}", index)
	})
	if len(utf16.Encode([]rune(prompt))) > 4000 {
		return nil, "", canvasError("画布协议提示词须为 1～4000 字符")
	}
	return refs, prompt, nil
}

// commitCanvasNodeVideo 仅核对执行连接和占用并持久化原任务，不读取素材字节。
func (s *service) commitCanvasNodeVideo(ctx context.Context, workflowID string, node NodeDTO, params VideoParamsDTO, refs []domain.CanvasVideoReference, prompt string, run RunDTO) (string, error) {
	canvasMu := s.canvasUserMutex(ctx)
	u, err := workflowUser(ctx)
	if err != nil {
		return "", err
	}
	if ctxutil.IsReadOnly(ctx) || s.canvasVideos == nil {
		return "", ErrUnauthorized
	}
	device, ok := canvasModel(node.Model)
	if !ok {
		return "", canvasError("画布协议模型引用无效")
	}
	if err := s.otherVideoRunConflict(ctx, workflowID, node.ID, "canvas"); err != nil {
		return "", err
	}
	canvasMu.Lock()
	defer canvasMu.Unlock()
	state, err := s.loadCanvasState(ctx, u.ID)
	if err != nil {
		return "", err
	}
	intent, _ := ctx.Value(batchRunKey{}).(batchRunIntent)
	if intent.RunID != "" {
		if i := canvasJobIndex(state, intent.RunID, ""); i >= 0 {
			j := state.Jobs[i]
			if j.WorkflowID != workflowID || j.NodeID != node.ID || j.BatchID != intent.BatchID || j.DeviceID != device {
				return "", ErrAlreadyRun
			}
			return j.ID, nil
		}
	}
	if i := canvasJobIndex(state, run.ID, ""); i >= 0 {
		j := state.Jobs[i]
		if j.WorkflowID != workflowID || j.NodeID != node.ID || j.DeviceID != device {
			return "", ErrAlreadyRun
		}
		return j.ID, nil
	}
	if !canvasConnectionAccepts(state, device) {
		return "", canvasError("该执行连接已暂停或解除，请先在辅助程序连接并开始领取")
	}
	for _, j := range state.Jobs {
		if j.WorkflowID == workflowID && j.NodeID == node.ID && canvasPending(j) {
			return "", ErrAlreadyRun
		}
	}
	if params.Mode == "omni" && !slices.ContainsFunc(state.Devices, func(d domain.CanvasVideoDevice) bool {
		return d.ID == device && d.ReferencesVersion == 1
	}) {
		return "", canvasError("请更新并连接支持全能参考的 EXE 或 Chrome 桥接客户端，无需重新配对")
	}
	j := domain.CanvasVideoJob{ID: run.ID, Attempt: 1, WorkflowID: workflowID, NodeID: node.ID, DeviceID: device, Title: node.Title, Prompt: prompt, Params: params, References: refs, Phase: "queued", Submission: "none", Revision: 1, BillingPolicy: "personal_unbilled", Run: run}
	if intent, ok := ctx.Value(batchRunKey{}).(batchRunIntent); ok {
		j.BatchID = intent.BatchID
	}
	// 已完成历史保持有界，所有未决检查点仍保留。
	if len(state.Jobs) >= 1000 {
		return "", canvasError("画布协议任务记录已达上限，请先完成或结束旧任务")
	}
	state.Jobs = append(state.Jobs, j)
	return run.ID, s.saveCanvasState(ctx, u.ID, state)
}

func canvasReferenceNames(refs []domain.CanvasVideoReference) []string {
	out := make([]string, len(refs))
	for i, ref := range refs {
		out[i] = ref.Name
	}
	return out
}

func browserNodeVideoParams(node NodeDTO) (VideoParamsDTO, error) {
	params := VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}
	if node.Video != nil {
		params = *node.Video
	}
	if params.Mode == "" {
		params.Mode = "omni"
	}
	if params.DurationSec == 0 {
		params.DurationSec = 15
	}
	if params.Resolution == "" {
		params.Resolution = "720p"
	}
	if params.AspectRatio == "" {
		params.AspectRatio = "16:9"
	}
	if params.Mode != "omni" || !slices.Contains([]int{5, 10, 15}, params.DurationSec) || params.Resolution != "720p" || !slices.Contains([]string{"16:9", "9:16", "1:1"}, params.AspectRatio) || params.Seed != nil || params.GenerateAudio != nil || params.CameraMovement != "" || params.FirstFrameAssetID != "" || params.LastFrameAssetID != "" {
		return VideoParamsDTO{}, browserError("个人账号参数不受支持，请重新选择；实际可用参数仍须由网页核对")
	}
	return params, nil
}

func preparedBrowserVideoContent(req contract.RequestDTO) ([]domain.BrowserVideoReference, []string, string, error) {
	if len(req.Audios) > 0 || len(req.Videos) > 0 {
		return nil, nil, "", browserError("个人账号浏览器连接目前支持文字和参考图片，请移除音频、视频附件")
	}
	prompt := strings.TrimSpace(contract.BuildInstruction(req.Instructions, req.Prompt, req.ReferenceText))
	if strings.TrimSpace(req.Input) != "" {
		if prompt != "" {
			prompt += "\n\n"
		}
		prompt += req.Input
	}
	if strings.TrimSpace(prompt) == "" {
		return nil, nil, "", browserError("请填写视频提示词")
	}
	refs := []domain.BrowserVideoReference{}
	names := []string{}
	for _, im := range req.Images {
		refs = append(refs, domain.BrowserVideoReference{AssetID: im.AssetID, Name: im.Name, Mime: im.Mime, SHA256: im.SHA256})
		names = append(names, im.Name)
	}
	return refs, names, prompt, nil
}

// commitBrowserNodeVideo 与个人和托管原生通道共用原配额、计费和检查点保护。
func (s *service) commitBrowserNodeVideo(ctx context.Context, workflowID string, node NodeDTO, params VideoParamsDTO, refs []domain.BrowserVideoReference, prompt string, req contract.RequestDTO, run RunDTO, batchHash string) (string, error) {
	if err := s.otherVideoRunConflict(ctx, workflowID, node.ID, "browser"); err != nil {
		return "", err
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return "", err
	}
	if ctxutil.IsReadOnly(ctx) || s.browserVideos == nil {
		return "", ErrUnauthorized
	}
	device, model, ok := browserModel(node.Model)
	if !ok {
		return "", browserError("个人账号模型无效，请重新选择")
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	storeOwner := u.ID
	if device == browserPoolDevice {
		storeOwner = 0
	}
	state, err := s.browserVideos.Load(ctx, storeOwner)
	if err != nil {
		return "", err
	}
	retry, retrying := ctx.Value(browserRetryKey{}).(domain.BrowserVideoJob)
	if retrying {
		if !slices.ContainsFunc(state.Devices, func(d domain.BrowserVideoDevice) bool {
			return d.ID == retry.DeviceID && !d.Revoked && (!retry.Pool || hostedSessionUsable(d, time.Now()) && d.Pool != nil && d.Pool.Enabled && slices.Contains(d.Pool.Models, model))
		}) {
			return "", browserError("原账号连接不可用，无法在原视频节点重试")
		}
	}
	if storeOwner == 0 {
		if state.Pool == nil || !state.Pool.Enabled {
			return "", browserError("网站账号池尚未启用或该型号未配置售价，请选择其他模型")
		}
		if s.billing == nil {
			return "", browserError("网站账号池计费暂不可用")
		}
		if _, err := s.freezePoolPrice(ctx, model, state.Pool.Prices[model]); err != nil {
			return "", browserError("网站账号池该型号未配置有效售价，请选择其他模型")
		}
		if !slices.ContainsFunc(state.Devices, func(d domain.BrowserVideoDevice) bool {
			return !d.Revoked && hostedSessionUsable(d, time.Now()) && d.Pool != nil && d.Pool.Enabled && slices.Contains(d.Pool.Models, model)
		}) {
			return "", browserError("网站账号池暂未配置该型号的可用账号")
		}
	} else if !slices.ContainsFunc(state.Devices, func(d domain.BrowserVideoDevice) bool { return d.ID == device && !d.Revoked }) {
		return "", browserError("请先连接个人账号浏览器")
	}
	if i := browserJobIndex(state, run.ID, ""); i >= 0 {
		j := state.Jobs[i]
		if browserJobOwner(storeOwner, j) != u.ID || j.WorkflowID != workflowID || j.NodeID != node.ID {
			return "", ErrAlreadyRun
		}
		return j.ID, nil
	}
	for _, j := range state.Jobs {
		if browserJobOwner(storeOwner, j) == u.ID && j.WorkflowID == workflowID && j.NodeID == node.ID && browserPending(j) {
			if samePreparingBatch(ctx, j, node.ID) {
				continue
			}
			return "", ErrAlreadyRun
		}
	}
	jobLimit := 100
	if storeOwner == 0 {
		jobLimit = 1000
	}
	if len(state.Jobs) >= jobLimit {
		// 先前任务完成时，用量存储可能暂不可用，
		// 不得丢弃唯一可靠保存的审计检查点。
		if err := s.syncBrowserUsage(ctx, state); err != nil {
			return "", browserError("使用记录正在恢复，请稍后重试")
		}
		state.Jobs = slices.DeleteFunc(state.Jobs, func(j domain.BrowserVideoJob) bool {
			return browserTerminal(j) && j.Published && j.ID != retry.ID && (j.RetriedBy != "" || !browserReviewRetryable(j))
		})
		if len(state.Jobs) >= jobLimit {
			return "", browserError("未完成任务过多，请先处理已有任务")
		}
	}
	id := run.ID
	j := domain.BrowserVideoJob{ID: id, WorkflowID: workflowID, NodeID: node.ID, DeviceID: device, Title: node.Title, Model: model, Prompt: prompt, Params: params, References: refs, Phase: "queued", Revision: 1, Run: run}
	if intent, ok := ctx.Value(batchRunKey{}).(batchRunIntent); ok && intent.PrepareAll {
		j.Batch = &domain.BrowserVideoBatch{ID: intent.BatchID, Order: intent.Order, Command: "prepare", SourceHash: batchHash,
			Layout: intent.Layout, Row: intent.Cell.Row, Col: intent.Cell.Col, Shape: intent.Shape, Refs: intent.Refs, RetryTarget: intent.RetryTarget, SubmitAll: intent.SubmitAll, RetryEach: intent.RetryEach}
	}
	j.PromptParts = browserPromptParts(req)
	if j.Batch != nil && j.Batch.SubmitAll && len(j.References) == 0 && len(j.PromptParts) == 0 {
		// 新纯文字批次也走节点原生草稿；没有图片时无需推断任何引用。
		j.PromptParts = []domain.BrowserPromptPart{{Text: prompt}}
	}
	if storeOwner == 0 {
		j.Pool, j.OwnerID, j.DeviceID = true, u.ID, ""
		j.Billing = &domain.BrowserPoolBilling{Price: state.Pool.Prices[model]}
		j.Billing.Plan, err = s.freezePoolPrice(ctx, model, j.Billing.Price)
		if err != nil {
			return "", err
		}
	}
	if retrying {
		target := *retry.Target
		j.RetryOf, j.Target, j.RetryGenerationKey = retry.ID, &target, target.GenerationKey
		// 账号池重试仍固定原账号；调度器可以等待该账号，
		// 不得切换到另一个画布。
		j.DeviceID = retry.DeviceID
		i := browserJobIndex(state, retry.ID, "")
		if i < 0 || state.Jobs[i].RetriedBy != "" {
			return "", browserError("原任务状态已变化，请刷新后重试")
		}
		state.Jobs[i].RetriedBy = id
	}
	state.Jobs = append(state.Jobs, j)
	if err := s.saveBrowserState(ctx, storeOwner, state); err != nil {
		return "", err
	}
	if j.Pool {
		i := len(state.Jobs) - 1
		if err := s.reserveBrowserPoolBilling(ctx, &state.Jobs[i]); err != nil {
			if retrying {
				if original := browserJobIndex(state, retry.ID, ""); original >= 0 {
					state.Jobs[original].RetriedBy = ""
				}
			}
			s.failPoolBilling(&state.Jobs[i])
			if saveErr := s.saveBrowserState(context.WithoutCancel(ctx), storeOwner, state); saveErr != nil {
				return "", saveErr
			}
			if publishErr := s.publishBrowserVideo(context.WithoutCancel(ctx), &state.Jobs[i]); publishErr != nil {
				return "", publishErr
			}
			if saveErr := s.saveBrowserState(context.WithoutCancel(ctx), storeOwner, state); saveErr != nil {
				return "", saveErr
			}
			return "", err
		}
		return id, s.saveBrowserState(ctx, storeOwner, state)
	}
	return id, nil
}
