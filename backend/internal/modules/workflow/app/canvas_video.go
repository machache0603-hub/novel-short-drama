package app

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
)

func canvasError(message string) error { return errs.InvalidParam(60047, message) }
func canvasModel(ref string) (string, bool) {
	p := strings.Split(ref, ":")
	if len(p) == 3 && p[0] == "canvas-protocol" && p[2] == "seedance-2.0-fast" && canvasID.MatchString(p[1]) {
		return p[1], true
	}
	return "", false
}

var canvasID = regexp.MustCompile(`^[A-Za-z0-9_:\-]{1,256}$`)

func canvasTerminal(j domain.CanvasVideoJob) bool {
	return slices.Contains([]string{"done", "failed", "stopped"}, j.Phase)
}
func canvasPending(j domain.CanvasVideoJob) bool { return !canvasTerminal(j) || !j.Published }
func canvasJobIndex(state domain.CanvasVideoState, id, device string) int {
	return slices.IndexFunc(state.Jobs, func(j domain.CanvasVideoJob) bool { return j.ID == id && (device == "" || j.DeviceID == device) })
}

func (s *service) CanvasVideoDevices(ctx context.Context) ([]domain.CanvasVideoDevice, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	if s.canvasVideos == nil {
		return []domain.CanvasVideoDevice{}, nil
	}
	s.canvasMu.Lock()
	defer s.canvasMu.Unlock()
	state, err := s.canvasVideos.Load(ctx, u.ID)
	if err != nil {
		return nil, err
	}
	devices := append([]domain.CanvasVideoDevice{}, state.Devices...)
	for i := range devices {
		devices[i].TokenHash = ""
		devices[i].Busy = slices.ContainsFunc(state.Jobs, func(j domain.CanvasVideoJob) bool { return j.DeviceID == devices[i].ID && canvasPending(j) })
	}
	return devices, nil
}
func (s *service) CanvasVideoPairing(ctx context.Context) (domain.BrowserVideoPairing, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return domain.BrowserVideoPairing{}, err
	}
	if ctxutil.IsReadOnly(ctx) || s.canvasVideos == nil {
		return domain.BrowserVideoPairing{}, ErrUnauthorized
	}
	s.canvasMu.Lock()
	defer s.canvasMu.Unlock()
	state, err := s.canvasVideos.Load(ctx, u.ID)
	if err != nil {
		return domain.BrowserVideoPairing{}, err
	}
	p := domain.BrowserVideoPairing{Code: fmt.Sprintf("%d.%s", u.ID, randHex(24)), ExpiresAt: time.Now().Add(5 * time.Minute)}
	state.PairHash, state.PairExpires = browserHash(p.Code), p.ExpiresAt
	return p, s.saveCanvasState(ctx, u.ID, state)
}
func (s *service) PairCanvasVideo(ctx context.Context, code, name, runtime, version string) (map[string]string, error) {
	parts := strings.Split(code, ".")
	if len(parts) != 2 || s.canvasVideos == nil {
		return nil, ErrUnauthorized
	}
	owner, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || owner <= 0 {
		return nil, ErrUnauthorized
	}
	name = strings.TrimSpace(name)
	if name == "" || len([]rune(name)) > 40 || !slices.Contains([]string{"electron", "chrome"}, runtime) || !validCanvasClientVersion(version) {
		return nil, canvasError("连接名称、运行方式或客户端版本无效")
	}
	s.canvasMu.Lock()
	defer s.canvasMu.Unlock()
	state, err := s.canvasVideos.Load(ctx, owner)
	if err != nil {
		return nil, err
	}
	if time.Now().After(state.PairExpires) || !browserSame(state.PairHash, browserHash(code)) {
		return nil, ErrUnauthorized
	}
	if len(state.Devices) >= 16 {
		return nil, canvasError("画布协议连接数量已达上限")
	}
	id := randHex(12)
	token := fmt.Sprintf("cv.%d.%s.%s", owner, id, randHex(32))
	state.Devices = append(state.Devices, domain.CanvasVideoDevice{ID: id, Name: name, Runtime: runtime, Version: version, ReferencesVersion: domain.CanvasClient(ctx).ReferencesVersion, TokenHash: browserHash(token), LastSeen: time.Now()})
	state.PairHash = ""
	if err = s.saveCanvasState(ctx, owner, state); err != nil {
		return nil, err
	}
	return map[string]string{"token": token, "deviceId": id}, nil
}

// Caller holds canvasMu. Narrow tokens authorize just their device's task queue.
func (s *service) canvasAuth(ctx context.Context, token string) (int64, string, domain.CanvasVideoState, error) {
	owner, device, state, err := s.canvasAuthState(ctx, token)
	if err == nil {
		for i := range state.Devices {
			if state.Devices[i].ID == device {
				state.Devices[i].LastSeen = time.Now()
			}
		}
	}
	return owner, device, state, err
}

// 纯鉴权保留原心跳时间，配置池可低频持久化在线状态。
func (s *service) canvasAuthState(ctx context.Context, token string) (int64, string, domain.CanvasVideoState, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 4 || parts[0] != "cv" || s.canvasVideos == nil {
		return 0, "", domain.CanvasVideoState{}, ErrUnauthorized
	}
	owner, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || owner <= 0 {
		return 0, "", domain.CanvasVideoState{}, ErrUnauthorized
	}
	state, err := s.canvasVideos.Load(ctx, owner)
	if err != nil {
		return 0, "", state, err
	}
	for _, d := range state.Devices {
		if d.ID == parts[2] && browserSame(d.TokenHash, browserHash(token)) {
			return owner, d.ID, state, nil
		}
	}
	return 0, "", state, ErrUnauthorized
}
func (s *service) RevokeCanvasVideo(ctx context.Context, id string) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	if ctxutil.IsReadOnly(ctx) || s.canvasVideos == nil {
		return ErrUnauthorized
	}
	s.canvasMu.Lock()
	defer s.canvasMu.Unlock()
	state, err := s.canvasVideos.Load(ctx, u.ID)
	if err != nil {
		return err
	}
	for _, j := range state.Jobs {
		if j.DeviceID == id && canvasPending(j) {
			return canvasError("请先结束该连接的未完成任务，再解除连接")
		}
	}
	state.Devices = slices.DeleteFunc(state.Devices, func(d domain.CanvasVideoDevice) bool { return d.ID == id })
	return s.saveCanvasState(ctx, u.ID, state)
}
func (s *service) canvasVideoModels(ctx context.Context) ([]VideoModelDTO, error) {
	devices, err := s.CanvasVideoDevices(ctx)
	if err != nil {
		return nil, err
	}
	out := []VideoModelDTO{}
	for _, d := range devices {
		label := "EXE 辅助程序"
		if d.Runtime == "chrome" {
			label = "Chrome 桥接"
		}
		modes := []contract.VideoModeDTO{{ID: "text", Name: "文生视频", DurationMin: 1, DurationMax: 15, DurationDefault: 5, PromptMax: 4000, AspectRatios: []string{"auto", "16:9", "9:16", "1:1", "4:3", "3:4"}, Resolutions: []string{}}}
		if d.ReferencesVersion == 1 {
			omni := modes[0]
			omni.ID, omni.Name, omni.ImageMax, omni.VideoMax, omni.TotalMediaMax = "omni", "全能参考", 10, 1, 11
			modes = append(modes, omni)
		}
		out = append(out, VideoModelDTO{Ref: "canvas-protocol:" + d.ID + ":seedance-2.0-fast", Name: "Seedance 2.0 Fast · 画布协议 · " + label + " · " + d.Name, Source: "personal", Protocol: domain.CanvasVideoProtocol, Model: "seedance-2.0-fast", Runtime: d.Runtime, ExecutionKind: "canvas-protocol", ConnectionName: d.Name, Ready: true, DefaultMode: "text", Modes: modes})
	}
	return out, nil
}
func (s *service) canvasActive(ctx context.Context, wf string, nodeIDs ...string) (bool, error) {
	if s.canvasVideos == nil {
		return false, nil
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return false, err
	}
	s.canvasMu.Lock()
	defer s.canvasMu.Unlock()
	state, err := s.canvasVideos.Load(ctx, u.ID)
	if err != nil {
		return false, err
	}
	return slices.ContainsFunc(state.Jobs, func(j domain.CanvasVideoJob) bool {
		return j.WorkflowID == wf && canvasPending(j) && (len(nodeIDs) == 0 || slices.Contains(nodeIDs, j.NodeID))
	}), nil
}

func (s *service) videoConnectorActive(ctx context.Context, wf string, nodeIDs ...string) (bool, error) {
	if active, err := s.canvasActive(ctx, wf, nodeIDs...); err != nil || active {
		return active, err
	}
	return s.browserActive(ctx, wf, nodeIDs...)
}
func (s *service) startCanvasVideo(ctx context.Context, f workflowFile, node NodeDTO, retained map[string]NodeRunDTO) (string, error) {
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
	if err := s.otherVideoRunConflict(ctx, f.Workflow.ID, node.ID, "canvas"); err != nil {
		return "", err
	}
	s.canvasMu.Lock()
	defer s.canvasMu.Unlock()
	state, err := s.canvasVideos.Load(ctx, u.ID)
	if err != nil {
		return "", err
	}
	if !slices.ContainsFunc(state.Devices, func(d domain.CanvasVideoDevice) bool {
		return d.ID == device
	}) {
		return "", canvasError("请先连接 EXE 辅助程序或 Chrome 桥接扩展")
	}
	intent, _ := ctx.Value(batchRunKey{}).(batchRunIntent)
	if intent.RunID != "" {
		if i := canvasJobIndex(state, intent.RunID, ""); i >= 0 {
			j := state.Jobs[i]
			if j.WorkflowID != f.Workflow.ID || j.NodeID != node.ID || j.BatchID != intent.BatchID || j.DeviceID != device {
				return "", ErrAlreadyRun
			}
			return j.ID, nil
		}
	}
	for _, j := range state.Jobs {
		if j.WorkflowID == f.Workflow.ID && j.NodeID == node.ID && canvasPending(j) {
			return "", ErrAlreadyRun
		}
	}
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
		return "", canvasError("画布协议支持 1～15 秒文生视频和全能参考；不支持所选扩展参数或首尾帧模式")
	}
	if params.Mode == "omni" && !slices.ContainsFunc(state.Devices, func(d domain.CanvasVideoDevice) bool {
		return d.ID == device && d.ReferencesVersion == 1
	}) {
		return "", canvasError("请更新并连接支持全能参考的 EXE 或 Chrome 桥接客户端，无需重新配对")
	}
	node.Video = &params
	id := nextBatchRunID(ctx, "cv_")
	states := map[string]*NodeRunDTO{}
	for key, value := range retained {
		v := value
		states[key] = &v
	}
	states[node.ID] = &NodeRunDTO{Status: "queued"}
	r := &liveRun{id: id, videoNodeID: node.ID, states: states, startedAt: time.Now(), status: "running"}
	nodes := map[string]NodeDTO{}
	for _, n := range f.Workflow.Nodes {
		nodes[n.ID] = n
	}
	up := []string{}
	for _, e := range f.Workflow.Edges {
		if e.To == node.ID && e.Kind != "version" {
			up = append(up, e.From)
		}
	}
	req, err := s.prepareNodeRequest(ctx, node, up, nodes, r, taskRequest(node, id), contract.MetadataDTO{StartMessage: "准备豆包画布协议任务"})
	if err != nil {
		return "", err
	}
	refs, err := canvasReferences(req)
	if err != nil {
		return "", err
	}
	if len(refs) > 0 && params.Mode != "omni" {
		return "", canvasError("请将画布协议模式切换为全能参考后发送素材")
	}
	prompt := strings.TrimSpace(contract.BuildInstruction(req.Instructions, req.Prompt, req.ReferenceText))
	if strings.TrimSpace(req.Input) != "" {
		if prompt != "" {
			prompt += "\n\n"
		}
		prompt += req.Input
	}
	if prompt == "" || len(utf16.Encode([]rune(prompt))) > 4000 {
		return "", canvasError("画布协议提示词须为 1～4000 字符")
	}
	for _, match := range canvasPromptReference.FindAllStringSubmatch(prompt, -1) {
		n, parseErr := strconv.Atoi(match[1])
		if parseErr != nil || n < 1 || n > len(refs) {
			return "", canvasError("提示词引用的参考素材序号无效")
		}
	}
	prompt = canvasPromptReference.ReplaceAllStringFunc(prompt, func(token string) string {
		match := canvasPromptReference.FindStringSubmatch(token)
		index, _ := strconv.Atoi(match[1])
		return fmt.Sprintf("{{ref %d}}", index)
	})
	if len(utf16.Encode([]rune(prompt))) > 4000 {
		return "", canvasError("画布协议提示词须为 1～4000 字符")
	}
	names := make([]string, len(refs))
	for i, ref := range refs {
		names[i] = ref.Name
	}
	r.states[node.ID] = &NodeRunDTO{Status: "queued", VideoProgress: canvasProgress("queued", ""), InputSnapshot: &InputSnapshotDTO{Prompt: prompt, Model: node.Model}, VideoSnapshot: &VideoSnapshotDTO{Prompt: prompt, Model: node.Model, Params: params, References: names}}
	j := domain.CanvasVideoJob{ID: id, Attempt: 1, WorkflowID: f.Workflow.ID, NodeID: node.ID, DeviceID: device, Title: node.Title, Prompt: prompt, Params: params, References: refs, Phase: "queued", Submission: "none", Revision: 1, BillingPolicy: "personal_unbilled", Run: r.snapshot()}
	if intent, ok := ctx.Value(batchRunKey{}).(batchRunIntent); ok {
		j.BatchID = intent.BatchID
	}
	// Keep bounded completed history while retaining every unfinished checkpoint.
	if len(state.Jobs) >= 1000 {
		return "", canvasError("画布协议任务记录已达上限，请先完成或结束旧任务")
	}
	state.Jobs = append(state.Jobs, j)
	return id, s.saveCanvasState(ctx, u.ID, state)
}

var canvasReasons = map[string]string{
	"retry_unavailable":            "原视频节点或生成记录已变化，已停止原节点重试；请核对原任务或选择重新生成",
	"session_unavailable":          "当前网页会话不可用，请打开豆包检查；如服务端明确要求，再处理登录或验证",
	"protocol_unavailable":         "当前网页协议尚未就绪，请更新客户端后检查原任务",
	"transport_timeout":            "通信超时，已保留原任务，请继续检查",
	"create_unknown":               "原工作区创建结果待核对，不会重新创建",
	"node_unknown":                 "原节点创建结果待核对，不会重复创建",
	"reference_upload_unknown":     "参考素材上传结果待核对，不会重复上传",
	"reference_register_unknown":   "参考素材注册结果待核对，不会重复注册",
	"reference_unavailable":        "参考素材不可用，请检查原任务素材及客户端能力",
	"reference_invalid":            "参考素材内容或格式无效，请检查原任务素材",
	"reference_upload_unavailable": "当前网页参考素材上传能力尚未就绪，请更新客户端后检查原任务",
	"submission_unknown":           "提交结果待核对，只检查原节点，不会重新生成",
	"identity_mismatch":            "原工作区、节点或生成身份不匹配，请核对原任务",
	"generation_failed":            "豆包明确返回请求或生成失败，请在原会话核对原因",
	"download_failed":              "视频结果取回失败，可继续取回原结果",
	"storage_unknown":              "资产写入结果待核对，禁止重复入库",
	"checkpoint_invalid":           "原任务检查点不完整，请核对客户端记录",
	"worker_error":                 "客户端执行中断，请查看原任务后继续检查",
	"quota_exhausted":              "当前豆包账号明确返回额度不足，请处理后检查原任务",
	"model_access":                 "当前会话没有所选模型权限，请处理后检查原任务",
}

func canvasProgress(phase, reason string) *contract.VideoProgressDTO {
	labels := map[string]string{"queued": "视频生成中", "preparing": "视频生成中", "submitting": "视频生成中", "accepted": "视频生成中", "generating": "视频生成中", "downloading": "视频生成中", "saving": "视频生成中", "review": "提交结果待核对", "attention": "客户端需要处理", "done": "视频已保存"}
	label := labels[phase]
	if reason != "" && canvasReasons[reason] != "" {
		label = canvasReasons[reason]
	}
	return &contract.VideoProgressDTO{Phase: "canvas_" + phase, Kind: "indeterminate", Label: label}
}

// Upload progress counts acknowledged original-file uploads. Preparation and
// upload intents never count as completed files or as generation percentages.
func canvasJobProgress(j domain.CanvasVideoJob) *contract.VideoProgressDTO {
	progress := canvasProgress(j.Phase, j.Reason)
	if j.RetrySource != nil && (j.Phase == "queued" || j.Phase == "preparing") && j.Reason == "" {
		progress.Label = "核对原任务"
		return progress
	}
	if (j.Phase == "review" && j.Reason == "reference_upload_unknown" || j.Phase == "attention" && j.Reason == "storage_unknown") && j.Diagnostic != nil && j.Diagnostic.Valid() && j.Diagnostic.Stage == "reference_upload" {
		d := j.Diagnostic
		if d.ReferenceIndex != nil && *d.ReferenceIndex < len(j.References) {
			ref := j.References[*d.ReferenceIndex]
			progress.Label = fmt.Sprintf("第 %d 份参考素材「%s」上传结果待核对", *d.ReferenceIndex+1, canvasReferenceFilename(ref.Name, ref.Mime))
		}
		if label := canvasUploadStateLabel(d.UploadState); label != "" {
			progress.Label += "；" + label
		}
		if d.UploadCode != nil {
			progress.Label += fmt.Sprintf("（错误码 %d）", *d.UploadCode)
		}
		if d.HTTPStatus != nil {
			progress.Label += fmt.Sprintf("；HTTP %d", *d.HTTPStatus)
		}
		progress.Label += canvasUploadDiagnosticDetails(d)
		if d.UploadState == "receipt_unavailable" {
			progress.Label += "。原记录已保留；无法恢复时请结束本站等待后重新发送"
		}
	}
	if j.Phase == "generating" && j.Reason == "" && j.GenerationPercent != nil && *j.GenerationPercent >= 0 && *j.GenerationPercent <= 100 && canvasHasReceipt(j.Checkpoint) {
		progress.Kind = "browser"
		progress.Progress = *j.GenerationPercent
		return progress
	}
	if (j.Phase != "queued" && j.Phase != "preparing") || j.Reason != "" || len(j.References) == 0 {
		return progress
	}
	uploaded := 0
	if j.Checkpoint != nil {
		for index, reference := range j.References {
			if index >= len(j.Checkpoint.References) {
				break
			}
			receipt := j.Checkpoint.References[index]
			if receipt.AssetID == reference.AssetID && receipt.SHA256 == reference.SHA256 && receipt.ReferenceIndex == reference.ReferenceIndex && slices.Contains([]string{"uploaded", "register_intent", "registered"}, receipt.Phase) {
				uploaded++
			}
		}
	}
	progress.Kind = "upload"
	progress.Label = fmt.Sprintf("上传素材 %d/%d", uploaded, len(j.References))
	progress.Progress = float64(uploaded) * 100 / float64(len(j.References))
	return progress
}
func canvasRun(j domain.CanvasVideoJob) RunDTO {
	r := j.Run
	r.States = map[string]NodeRunDTO{}
	for key, value := range j.Run.States {
		r.States[key] = value
	}
	st := r.States[j.NodeID]
	if j.Phase == "failed" && j.Reason == "generation_failed" {
		st.CanvasFailure = cloneCanvasDiagnostic(j.Diagnostic)
		st.VideoProgress = canvasProgress("failed", j.Reason)
	}
	if !canvasTerminal(j) {
		st.Status = "running"
		st.Error = ""
		st.VideoProgress = canvasJobProgress(j)
		if j.Phase == "queued" {
			st.Status = "queued"
		}
		if j.Phase == "attention" || j.Phase == "review" {
			st.Error = st.VideoProgress.Label
		}
	}
	r.States[j.NodeID] = st
	if canvasTerminal(j) && !j.Published {
		r.Status = "running"
		st.Status = "running"
		st.OutputAssetID = ""
		st.VideoProgress = canvasProgress("saving", "")
		r.States[j.NodeID] = st
	}
	return r
}
func (s *service) canvasVideoRun(ctx context.Context, wf, id string) (RunDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return RunDTO{}, err
	}
	if s.canvasVideos == nil {
		return RunDTO{}, ErrRunNotFound
	}
	s.canvasMu.Lock()
	defer s.canvasMu.Unlock()
	state, err := s.canvasVideos.Load(ctx, u.ID)
	if err != nil {
		return RunDTO{}, err
	}
	i := canvasJobIndex(state, id, "")
	if i < 0 || state.Jobs[i].WorkflowID != wf {
		return RunDTO{}, ErrRunNotFound
	}
	return canvasRun(state.Jobs[i]), nil
}
func (s *service) projectCanvasRun(ctx context.Context, wf string, detail *WorkflowDetail, f workflowFile) error {
	if s.canvasVideos == nil {
		return nil
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	s.canvasMu.Lock()
	defer s.canvasMu.Unlock()
	state, err := s.canvasVideos.Load(ctx, u.ID)
	if err != nil {
		return err
	}
	for _, j := range state.Jobs {
		if j.WorkflowID == wf && (canvasPending(j) || j.Run.VideoNodeID != "" || storedVideoRunRank(f, j.ID) > 0) {
			projectVideoRun(detail, f, canvasRun(j), j.NodeID)
		}
		if j.WorkflowID == wf && canvasPending(j) {
			if j.BatchID != "" {
				continue
			} // 批次按每项原运行投影，不用单项覆盖整张画布。
			r := canvasRun(j)
			detail.LastRun = &r
		}
	}
	return nil
}
