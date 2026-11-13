package app

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
)

func browserError(message string) error { return errs.InvalidParam(60041, message) }

// Site resource limits for the browser connector, not a declaration of the
// Doubao web application's upload limits. The page must still accept each file.
const browserReferenceImageBytes = 30 << 20
const browserReferenceTotalBytes = 200 << 20

func browserHash(value string) string {
	h := sha256.Sum256([]byte(value))
	return hex.EncodeToString(h[:])
}
func browserSame(a, b string) bool {
	return a != "" && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}
func browserTerminal(j domain.BrowserVideoJob) bool {
	return j.Phase == "done" || j.Phase == "failed" || j.Phase == "stopped"
}
func browserPending(j domain.BrowserVideoJob) bool { return !browserTerminal(j) || !j.Published }

func (s *service) BrowserDevices(ctx context.Context) ([]domain.BrowserVideoDevice, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, err
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.browserVideos.Load(ctx, u.ID)
	if err != nil {
		return nil, err
	}
	out := []domain.BrowserVideoDevice{}
	for _, d := range state.Devices {
		if !d.Revoked {
			d.TokenHash = ""
			out = append(out, d)
		}
	}
	return out, nil
}

func (s *service) BrowserPairing(ctx context.Context) (domain.BrowserVideoPairing, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return domain.BrowserVideoPairing{}, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return domain.BrowserVideoPairing{}, ErrUnauthorized
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.browserVideos.Load(ctx, u.ID)
	if err != nil {
		return domain.BrowserVideoPairing{}, err
	}
	p := domain.BrowserVideoPairing{Code: fmt.Sprintf("%d.%s", u.ID, randHex(24)), ExpiresAt: time.Now().Add(5 * time.Minute)}
	state.PairHash, state.PairExpires = browserHash(p.Code), p.ExpiresAt
	return p, s.saveBrowserState(ctx, u.ID, state)
}

func (s *service) BrowserPair(ctx context.Context, code, name string) (map[string]string, error) {
	parts := strings.Split(code, ".")
	if len(parts) != 2 {
		return nil, ErrUnauthorized
	}
	owner, err := strconv.ParseInt(parts[0], 10, 64)
	isPool := parts[0] == browserPoolDevice
	if isPool {
		return nil, browserError("网站号池已改为服务器托管，请在管理员页面导入 Cookie")
	}
	if err != nil || owner <= 0 && !isPool {
		return nil, ErrUnauthorized
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.browserVideos.Load(ctx, owner)
	if err != nil {
		return nil, err
	}
	if time.Now().After(state.PairExpires) || !browserSame(state.PairHash, browserHash(code)) {
		return nil, ErrUnauthorized
	}
	limit := 16
	if isPool {
		limit = 100
	}
	if len(state.Devices) >= limit {
		return nil, browserError("浏览器连接数量已达上限")
	}
	id := randHex(12)
	token := fmt.Sprintf("bv.%d.%s.%s", owner, id, randHex(32))
	if isPool {
		token = "bv.pool." + id + "." + randHex(32)
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = "我的浏览器"
	}
	if len([]rune(name)) > 40 {
		return nil, browserError("连接名称最多 40 字")
	}
	d := domain.BrowserVideoDevice{ID: id, Name: name, TokenHash: browserHash(token), LastSeen: time.Now()}
	if isPool {
		d.Pool = &domain.BrowserPoolAccount{DailyLimit: 2, Models: []string{"seedance-2.0-fast"}}
		poolSettings(&state).Revision++
	}
	state.Devices = append(state.Devices, d)
	state.PairHash = ""
	if err := s.saveBrowserState(ctx, owner, state); err != nil {
		return nil, err
	}
	scope := "personal"
	if isPool {
		scope = "pool"
	}
	return map[string]string{"token": token, "deviceId": id, "scope": scope}, nil
}

// Caller holds browserMu. An opaque token can access one device, never another
// user's canvas, assets, API keys or ordinary authenticated site endpoints.
func (s *service) browserAuth(ctx context.Context, token string) (int64, string, domain.BrowserVideoState, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 4 || parts[0] != "bv" {
		return 0, "", domain.BrowserVideoState{}, ErrUnauthorized
	}
	owner, err := strconv.ParseInt(parts[1], 10, 64)
	if parts[1] == browserPoolDevice {
		owner, err = 0, nil
	}
	if err != nil || owner <= 0 && parts[1] != browserPoolDevice {
		return 0, "", domain.BrowserVideoState{}, ErrUnauthorized
	}
	state, err := s.browserVideos.Load(ctx, owner)
	if err != nil {
		return 0, "", state, err
	}
	for i, d := range state.Devices {
		if d.ID == parts[2] && !d.Revoked && browserSame(d.TokenHash, browserHash(token)) {
			state.Devices[i].LastSeen = time.Now()
			return owner, d.ID, state, nil
		}
	}
	return 0, "", state, ErrUnauthorized
}

func (s *service) RevokeBrowser(ctx context.Context, id string) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	if ctxutil.IsReadOnly(ctx) {
		return ErrUnauthorized
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.browserVideos.Load(ctx, u.ID)
	if err != nil {
		return err
	}
	for _, j := range state.Jobs {
		if j.DeviceID == id && browserPending(j) {
			return browserError("请先停止该浏览器的未完成任务，再解除连接")
		}
	}
	state.Devices = slices.DeleteFunc(state.Devices, func(d domain.BrowserVideoDevice) bool { return d.ID == id })
	return s.saveBrowserState(ctx, u.ID, state)
}

func (s *service) browserModels(ctx context.Context) ([]VideoModelDTO, error) {
	if s.browserVideos == nil {
		return nil, nil
	}
	devices, err := s.BrowserDevices(ctx)
	if err != nil {
		return nil, err
	}
	list := []VideoModelDTO{}
	for _, d := range devices {
		for _, variant := range []string{"seedance-2.0", "seedance-2.0-fast"} {
			list = append(list, browserVideoModel(d.ID, variant, "豆包个人账号 · "+d.Name, "personal"))
		}
	}
	pool, err := s.poolModels(ctx)
	return append(list, pool...), err
}

func browserVideoModel(device, variant, label, source string) VideoModelDTO {
	name := label + " · Seedance 2.0"
	if strings.HasSuffix(variant, "-fast") {
		name += " Fast"
	}
	return VideoModelDTO{Ref: "browser:" + device + ":" + variant, Name: name, Source: source, Protocol: "doubao-browser", Model: variant, Ready: true, DefaultMode: "omni", Modes: []contract.VideoModeDTO{{ID: "omni", Name: "多图参考", DurationMin: 5, DurationMax: 15, DurationOptions: []int{5, 10, 15}, DurationDefault: 15, ImageMax: 9, Resolutions: []string{"720p"}, AspectRatios: []string{"16:9", "9:16", "1:1"}}}}
}

func browserModel(ref string) (string, string, bool) {
	p := strings.Split(ref, ":")
	if len(p) == 3 && p[0] == "browser" && (p[2] == "seedance-2.0" || p[2] == "seedance-2.0-fast") {
		return p[1], p[2], true
	}
	return "", "", false
}

// Called while holding the workflow lock, before paid route admission/billing.
func (s *service) startBrowserVideo(ctx context.Context, f workflowFile, node NodeDTO, retained map[string]NodeRunDTO) (string, error) {
	if err := s.otherVideoRunConflict(ctx, f.Workflow.ID, node.ID, "browser"); err != nil {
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
		if state.Pool == nil || !state.Pool.Enabled || !validPoolPrice(state.Pool.Prices[model]) {
			return "", browserError("网站账号池尚未启用或该型号未配置售价，请选择其他模型")
		}
		if s.billing == nil {
			return "", browserError("网站账号池计费暂不可用")
		}
		if !slices.ContainsFunc(state.Devices, func(d domain.BrowserVideoDevice) bool {
			return !d.Revoked && hostedSessionUsable(d, time.Now()) && d.Pool != nil && d.Pool.Enabled && slices.Contains(d.Pool.Models, model)
		}) {
			return "", browserError("网站账号池暂未配置该型号的可用账号")
		}
	} else if !slices.ContainsFunc(state.Devices, func(d domain.BrowserVideoDevice) bool { return d.ID == device && !d.Revoked }) {
		return "", browserError("请先连接个人账号浏览器")
	}
	for _, j := range state.Jobs {
		if browserJobOwner(storeOwner, j) == u.ID && j.WorkflowID == f.Workflow.ID && j.NodeID == node.ID && browserPending(j) {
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
		// Never discard the only durable audit checkpoint if the usage store
		// was temporarily unavailable during an earlier task completion.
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
		return "", browserError("个人账号参数不受支持，请重新选择；实际可用参数仍须由网页核对")
	}
	node.Video = &params
	id := nextBatchRunID(ctx, "br_")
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
	for _, edge := range f.Workflow.Edges {
		if edge.To == node.ID && edge.Kind != "version" {
			up = append(up, edge.From)
		}
	}
	req, err := s.prepareNodeRequest(ctx, node, up, nodes, r, taskRequest(node, id), contract.MetadataDTO{StartMessage: "准备个人账号视频任务"})
	if err != nil {
		return "", err
	}
	if len(req.Audios) > 0 || len(req.Videos) > 0 {
		return "", browserError("个人账号浏览器连接目前支持文字和参考图片，请移除音频、视频附件")
	}
	prompt := strings.TrimSpace(contract.BuildInstruction(req.Instructions, req.Prompt, req.ReferenceText))
	if strings.TrimSpace(req.Input) != "" {
		if prompt != "" {
			prompt += "\n\n"
		}
		prompt += req.Input
	}
	if strings.TrimSpace(prompt) == "" {
		return "", browserError("请填写视频提示词")
	}
	refs := []domain.BrowserVideoReference{}
	names := []string{}
	for _, im := range req.Images {
		refs = append(refs, domain.BrowserVideoReference{AssetID: im.AssetID, Name: im.Name, Mime: im.Mime, SHA256: im.SHA256})
		names = append(names, im.Name)
	}
	r.states[node.ID] = &NodeRunDTO{Status: "queued", VideoProgress: browserVideoProgress("queued", nil), InputSnapshot: &InputSnapshotDTO{Prompt: prompt, Model: node.Model}, VideoSnapshot: &VideoSnapshotDTO{Prompt: prompt, Model: node.Model, Params: params, References: names}}
	j := domain.BrowserVideoJob{ID: id, WorkflowID: f.Workflow.ID, NodeID: node.ID, DeviceID: device, Title: node.Title, Model: model, Prompt: prompt, Params: params, References: refs, Phase: "queued", Revision: 1, Run: r.snapshot()}
	if intent, ok := ctx.Value(batchRunKey{}).(batchRunIntent); ok && intent.PrepareAll {
		j.Batch = &domain.BrowserVideoBatch{ID: intent.BatchID, Order: intent.Order, Command: "prepare", SourceHash: videoBatchFingerprint(f.Workflow, node.ID, nil),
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
	}
	if retrying {
		target := *retry.Target
		j.RetryOf, j.Target, j.RetryGenerationKey = retry.ID, &target, target.GenerationKey
		// Pool retries also stay with the same account. The scheduler may wait
		// for that account, but must never rotate to a different canvas.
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

func browserJobIndex(state domain.BrowserVideoState, id, device string) int {
	return slices.IndexFunc(state.Jobs, func(j domain.BrowserVideoJob) bool { return j.ID == id && (device == "" || j.DeviceID == device) })
}

func browserJobRun(j domain.BrowserVideoJob, state domain.BrowserVideoState) RunDTO {
	r := j.Run
	st := r.States[j.NodeID]
	st.Queue = nil
	if progress := browserVideoProgress(j.Phase, j.GenerationPercent); progress != nil {
		st.VideoProgress = progress
		if j.Phase == "preparing" {
			st.VideoProgress.Label = browserPreparationLabel(j)
		}
		if j.Phase == "downloading" {
			st.VideoProgress.Label = browserDeliveryLabel(j)
		}
		if label := browserRetryLabel(j); label != "" {
			st.VideoProgress.Label = label
		}
	}
	if j.Phase == "queued" {
		st.Queue = poolQueue(state, j)
		if j.Pool {
			st.VideoProgress.Label = poolWaitLabel(state, j.Model)
		}
		if j.RetryOf != "" {
			st.VideoProgress.Label = "等待原账号浏览器重试（扩展 0.1.20 或更新）"
		}
	}
	r.States[j.NodeID] = st
	if browserTerminal(j) && !j.Published {
		r.Status = "running"
		st.Status = "running"
		st.OutputAssetID = ""
		st.VideoProgress = browserVideoProgress("saving", nil)
		r.States[j.NodeID] = st
	}
	return r
}

func (s *service) browserRun(ctx context.Context, wf, id string) (RunDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return RunDTO{}, err
	}
	if s.browserVideos == nil {
		return RunDTO{}, ErrRunNotFound
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	_, state, err := s.browserUserJobState(ctx, u.ID, id)
	if err != nil {
		return RunDTO{}, err
	}
	i := browserJobIndex(state, id, "")
	if i < 0 || state.Jobs[i].WorkflowID != wf {
		return RunDTO{}, ErrRunNotFound
	}
	return browserJobRun(state.Jobs[i], state), nil
}

// finishedBatchJobs 已结束批次（取消/完成，或已转入历史）留下的浏览器任务，以及节点已删除的批次任务。
// 它们由批次界面展示并可「结束等待」，不能投影成整张画布的当前运行，否则编辑栏和停止按钮会被长期占用。
func finishedBatchJobs(f workflowFile, nodes []NodeDTO) func(domain.BrowserVideoJob) bool {
	present := make(map[string]bool, len(nodes))
	for _, n := range nodes {
		present[n.ID] = true
	}
	finished := map[string]bool{}
	for _, b := range f.VideoBatchHistory {
		finished[b.ID] = true
	}
	if f.VideoBatch != nil && f.VideoBatch.Batch.Status != "running" && f.VideoBatch.Batch.Status != "paused" {
		finished[f.VideoBatch.Batch.ID] = true
	}
	return func(j domain.BrowserVideoJob) bool {
		return j.Batch != nil && j.Batch.ID != "" && (finished[j.Batch.ID] || !present[j.NodeID])
	}
}

// finishedBatchLeftoverCount 本画布上已结束批次留下、仍未结束的浏览器任务数。
// 它们会继续占用个人连接的领取，发送新任务前需先「结束等待」。
func (s *service) finishedBatchLeftoverCount(ctx context.Context, f workflowFile) (int, error) {
	if s.browserVideos == nil {
		return 0, nil
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return 0, err
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.userBrowserState(ctx, u.ID)
	if err != nil {
		return 0, err
	}
	leftover := finishedBatchJobs(f, f.Workflow.Nodes)
	count := 0
	for _, j := range state.Jobs {
		if (!j.Pool || j.OwnerID == u.ID) && j.WorkflowID == f.Workflow.ID && browserPending(j) && leftover(j) {
			count++
		}
	}
	return count, nil
}

func (s *service) projectBrowserRun(ctx context.Context, wf string, detail *WorkflowDetail, f workflowFile) error {
	if s.browserVideos == nil {
		return nil
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.userBrowserState(ctx, u.ID)
	if err != nil {
		return err
	}
	leftover := finishedBatchJobs(f, detail.Workflow.Nodes)
	for _, j := range state.Jobs {
		if (!j.Pool || j.OwnerID == u.ID) && j.WorkflowID == wf && (browserPending(j) || j.Run.VideoNodeID != "" || storedVideoRunRank(f, j.ID) > 0) {
			projectVideoRun(detail, f, browserJobRun(j, state), j.NodeID)
		}
		if (!j.Pool || j.OwnerID == u.ID) && j.WorkflowID == wf && browserPending(j) && !leftover(j) {
			r := browserJobRun(j, state)
			detail.LastRun = &r
		}
	}
	return nil
}

func (s *service) browserActive(ctx context.Context, wf string, nodeIDs ...string) (bool, error) {
	if s.browserVideos == nil {
		return false, nil
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return false, err
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	state, err := s.userBrowserState(ctx, u.ID)
	if err != nil {
		return false, err
	}
	return slices.ContainsFunc(state.Jobs, func(j domain.BrowserVideoJob) bool {
		if samePreparingBatch(ctx, j, "") {
			return false
		}
		return (!j.Pool || j.OwnerID == u.ID) && j.WorkflowID == wf && browserPending(j) && (len(nodeIDs) == 0 || slices.Contains(nodeIDs, j.NodeID))
	}), nil
}

func validBrowserSession(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Host == "www.doubao.com" && u.User == nil && strings.HasPrefix(u.Path, "/chat/") && u.Path != "/chat/create-video" && u.RawQuery == "" && u.Fragment == ""
}

var browserMessages = map[string]string{
	"quota_exhausted":            "当前账号额度已用完，等待恢复",
	"model_access":               "当前账号没有所选型号的使用权限",
	"pool_billing":               "本站余额或计费状态异常，本次任务未提交，请检查余额后重试",
	"reference_download":         "参考图读取失败，请检查网络后继续；不会重新生成视频",
	"reference_timeout":          "参考图读取超时，请检查网络后继续",
	"reference_size":             "参考图文件超过本站单张 30MiB 限额，请调整素材后重试",
	"reference_decode":           "参考图无法解码，请检查图片文件后重试",
	"reference_transfer":         "参考图分块传输未完成，可继续检查原节点",
	"reference_upload":           "尚未确认参考图上传完成，请在原节点核对后继续检查",
	"direct_reference_adapter":   "素材上传准备失败，无需手动授权，请保留原页面后继续检查",
	"direct_reference_auth":      "本次素材上传授权未确认，请检查个人账号页面",
	"direct_reference_upload":    "服务器素材上传结果待核对，未通过本机重新上传",
	"editor_not_ready":           "豆包画布输入框尚未就绪，请在扩展点击“打开执行窗口”，待输入框加载后再点击“继续检查”",
	"node_component_unavailable": "当前视频节点组件尚未就绪，其他任务可继续准备；请核对原节点后继续检查",
	"node_draft_conflict":        "当前视频节点的名称、正文、参考图或参数与任务不一致，请核对原节点后继续检查",
	"controls_not_ready":         "豆包画布控件尚未就绪，请在扩展打开执行窗口核对后继续检查，原任务已保留",
	"execution_window":           "执行窗口已关闭或无法确认，请在扩展点击“打开执行窗口”后继续检查，原任务已保留",
	"window_minimized":           "执行窗口已最小化，当前步骤需要打开新页面，请在扩展点击“打开执行窗口”后继续检查",
	"page_connection":            "扩展与任务页面通信中断，请打开原页面后继续检查",
	"preparation_storage":        "浏览器未能保存准备进度，请检查浏览器存储空间后继续",
	"connection":                 "网站连接暂时中断，请检查网络后继续",
	"canvas_adapter":             "画布已就绪，但视频节点提交与回传尚未接通，任务已暂停",
	"login":                      "请在豆包网页完成登录，再在浏览器扩展中继续任务",
	"verification":               "请在豆包网页完成验证，再在浏览器扩展中继续任务",
	"parameters":                 "网页未提供所选参数，已停止自动提交，请在网页核对",
	"page_changed":               "暂未确认豆包画布控件，请在扩展打开执行窗口核对后继续检查，原任务已保留",
	"uncertain":                  "提交结果待确认，请在原网页核对；系统不会自动重复生成",
	"retry_unavailable":          "未能确认豆包画布的重新生成组件，自动重试已暂停；请在原网页处理后继续检查",
	"retry_stalled":              "自动重试多次未被豆包受理，本项已暂停；请在原网页核对账号状态后继续检查",
	"node_creation_unconfirmed":  "视频节点创建结果待核对，尚未提交生成；请保留原画布后继续检查",
	"download":                   "视频已生成，回传失败；请在扩展中重试回传，无需重新生成",
	"download_timeout":           "成片传输长时间没有进展，已暂停；请在扩展中继续检查，只恢复回传，不会重新生成",
	"download_permission":        "成片等待下载授权；请打开浏览器扩展，点击“允许视频下载”后继续，无需重新生成",
	"result_parameters":          "成片时长、画幅或分辨率与请求不一致，已暂停回传，请核对原视频",
	"generation":                 "个人账号视频生成失败，请在原网页查看任务",
	"content_review":             "审核不通过，请检查提示词和参考素材后重试",
	"disconnected":               "浏览器暂时离线，等待重新连接",
}
