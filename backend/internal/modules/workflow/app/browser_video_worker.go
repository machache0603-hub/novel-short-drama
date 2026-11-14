package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
	"context"
	"crypto/sha256"
	"fmt"
	"strings"
	"time"
)

// Claim returns the same in-flight job after reconnection. A submitting job is
// never put back in queued: an uncertain browser click must be reconciled.
func (s *service) ClaimBrowserVideo(ctx context.Context, token string) (*domain.BrowserVideoJob, error) {
	if err := s.repairBrowserPublication(ctx, token); err != nil {
		return nil, err
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	owner, device, state, err := s.browserAuth(ctx, token)
	if err != nil {
		return nil, err
	}
	selected := -1
	batchSelected, batchHandled, batchErr := claimPreparedBrowser(ctx, &state, owner, device)
	if batchErr != nil {
		return nil, batchErr
	}
	if batchHandled {
		if batchSelected < 0 {
			return nil, nil
		}
		if state.Jobs[batchSelected].Batch.SubmitAll && state.Jobs[batchSelected].Batch.Command == "prepare" && (state.Jobs[batchSelected].Phase == "queued" || batchPreparationEligible(state.Jobs[batchSelected])) {
			granted, e := s.claimWholePreparation(ctx, &state, owner, device, batchSelected)
			if e != nil {
				return nil, e
			}
			// 其他批次占满全站名额时，仍继续本连接已持有租约的工作。
			if granted < 0 {
				for i, pending := range state.Jobs {
					if pending.DeviceID == device && pending.Batch != nil && pending.Batch.SubmitAll && batchPreparationEligible(pending) && pending.Batch.PrepareUntil > time.Now().Unix() {
						granted, e = s.claimWholePreparation(ctx, &state, owner, device, i)
						break
					}
				}
			}
			if e != nil || granted < 0 {
				return nil, e
			}
			batchSelected = granted
		} else if domain.BrowserPreparationWindowCapable(ctx) {
			claimBatchPreparationWindow(&state, owner, device, batchSelected)
		}
		if err := s.saveBrowserState(ctx, owner, state); err != nil {
			return nil, err
		}
		job := browserWorkerJob(state.Jobs[batchSelected], state, device)
		if job.Batch.SubmitAll {
			job.Batch.PreparePeers = wholePreparationPeers(state, state.Jobs[batchSelected], device)
		} else if domain.BrowserPreparationWindowCapable(ctx) {
			job.Batch.PreparePeers = batchPreparationPeers(state, state.Jobs[batchSelected], device)
		}
		return job, nil
	}
	for i, j := range state.Jobs {
		if j.Batch != nil {
			continue
		}
		if j.DeviceID == device && !browserTerminal(j) && j.Phase != "queued" {
			if j.ReferenceMode == "canvas-v1" && !domain.BrowserNativeReferencesCapable(ctx) && !j.SubmissionStarted {
				return nil, browserError("当前任务使用画布原生图片引用，请将豆包扩展更新至 0.1.26 或更新版本")
			}
			if j.RetryOf != "" && !domain.BrowserRetryCapable(ctx) {
				return nil, nil
			}
			selected = i
			break
		}
	}
	if selected < 0 {
		for i, j := range state.Jobs {
			if j.Batch != nil {
				continue
			}
			if j.RetryOf != "" && !domain.BrowserRetryCapable(ctx) {
				continue
			}
			eligible := j.DeviceID == device
			if owner == 0 {
				eligible = state.Pool != nil && state.Pool.Enabled && j.Billing != nil && j.Billing.Ready && poolJobCandidate(state, j, time.Now()) == device
			}
			if eligible && j.Phase == "queued" {
				selected = i
				if owner == 0 {
					j.DeviceID = device
					j.Attempt++
				}
				j.Phase = "preparing"
				if domain.BrowserNativeReferencesCapable(ctx) && len(j.PromptParts) > 0 && len(j.References) > 0 {
					j.ReferenceMode = "canvas-v1"
				}
				j.Revision++
				st := j.Run.States[j.NodeID]
				st.Status = "running"
				st.VideoProgress = browserVideoProgress("preparing", nil)
				j.Run.States[j.NodeID] = st
				state.Jobs[i] = j
				break
			}
		}
	}
	if err := s.saveBrowserState(ctx, owner, state); err != nil {
		return nil, err
	}
	if selected < 0 {
		return nil, nil
	}
	j := state.Jobs[selected]
	j.Run = RunDTO{}
	j.UsageRecord = nil
	j.RetriedBy = ""
	j.OwnerID, j.Billing = 0, nil
	for _, d := range state.Devices {
		if d.ID == device {
			cache := d.CanvasCache
			j.CanvasCache = &cache
			break
		}
	}
	return &j, nil
}

func (s *service) repairBrowserPublication(ctx context.Context, token string) error {
	s.browserMu.Lock()
	owner, device, state, err := s.browserAuth(ctx, token)
	s.browserMu.Unlock()
	if err != nil {
		return err
	}
	if owner == 0 {
		return s.repairBrowserPool(ctx)
	}
	for _, job := range state.Jobs {
		if job.DeviceID != device || !browserTerminal(job) || job.Published {
			continue
		}
		ownerCtx := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: owner})
		unlock := s.lockWorkflow(ownerCtx, job.WorkflowID)
		s.browserMu.Lock()
		latest, loadErr := s.browserVideos.Load(ctx, owner)
		if loadErr == nil {
			i := browserJobIndex(latest, job.ID, device)
			if i >= 0 {
				loadErr = s.publishBrowserVideo(ownerCtx, &latest.Jobs[i])
				if loadErr == nil {
					loadErr = s.saveBrowserState(ctx, owner, latest)
				}
			}
		}
		s.browserMu.Unlock()
		unlock()
		if loadErr != nil {
			return loadErr
		}
	}
	return nil
}

func (s *service) BrowserReference(ctx context.Context, token, id, assetID string) (string, string, []byte, error) {
	name, _, mime, data, err := s.browserReference(ctx, token, id, assetID)
	return name, mime, data, err
}

// 名称和序号来自原任务；只修正返回副本，不改写旧任务或资产记录。
func (s *service) browserReference(ctx context.Context, token, id, assetID string) (string, int, string, []byte, error) {
	s.browserMu.Lock()
	owner, device, state, err := s.browserAuth(ctx, token)
	s.browserMu.Unlock()
	if err != nil {
		return "", 0, "", nil, err
	}
	i := browserJobIndex(state, id, device)
	if i < 0 || browserTerminal(state.Jobs[i]) || !validPoolAttempt(ctx, state.Jobs[i]) {
		return "", 0, "", nil, ErrRunNotFound
	}
	found, expectedHash, name, number := false, "", "", 1
	for n, ref := range state.Jobs[i].References {
		if ref.AssetID == assetID {
			found = true
			expectedHash = ref.SHA256
			name, number = ref.Name, n+1
		}
	}
	if !found || s.assets == nil {
		return "", 0, "", nil, ErrUnauthorized
	}
	file, err := s.assets.ReadAsset(ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: browserJobOwner(owner, state.Jobs[i])}), assetID)
	if err != nil {
		return "", 0, "", nil, browserError(videoReferenceImageError(number, name, "无法读取，请检查原素材").Error())
	}
	if name == "" {
		name = file.Name
	}
	if len(file.Data) == 0 || len(file.Data) > browserReferenceImageBytes {
		return "", 0, "", nil, browserError(videoReferenceImageError(number, name, "已变更或超过本站单张 30MB 上限，请检查原素材").Error())
	}
	if expectedHash != "" && fmt.Sprintf("%x", sha256.Sum256(file.Data)) != expectedHash {
		return "", 0, "", nil, browserError(videoReferenceImageError(number, name, "内容已变更，请结束原任务后重新发送").Error())
	}
	_, mime, err := videoReferenceImageConfig(file.Data, number, name)
	if err != nil {
		return "", 0, "", nil, browserError(err.Error())
	}
	return videoReferenceFilename(name, mime), number, mime, file.Data, nil
}

// Lock order is always workflow -> browser. This also prevents a user stop
// racing with result publication or uploading the same result twice.
func (s *service) browserJobContext(ctx context.Context, token, id string) (context.Context, string, error) {
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	owner, device, state, err := s.browserAuth(ctx, token)
	if err != nil {
		return ctx, "", err
	}
	i := browserJobIndex(state, id, device)
	if i < 0 || !validPoolAttempt(ctx, state.Jobs[i]) {
		return ctx, "", ErrRunNotFound
	}
	return ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: browserJobOwner(owner, state.Jobs[i])}), state.Jobs[i].WorkflowID, nil
}

func browserTransition(from, to string) bool {
	if from == to {
		return true
	}
	switch to {
	case "prepared", "verified":
		return from == "preparing"
	case "submitting":
		return from == "preparing"
	case "accepted":
		return from == "submitting" || from == "attention"
	case "generating":
		return from == "accepted"
	case "downloading":
		return from == "accepted" || from == "generating" || from == "attention"
	case "attention":
		return from != "queued" && !strings.Contains("done failed stopped", from)
	case "preparing":
		return from == "attention" // allowed only with no submission intent
	case "failed":
		return from == "preparing" || from == "accepted" || from == "generating"
	}
	return false
}

func (s *service) UpdateBrowserVideo(ctx context.Context, token, id string, event domain.BrowserVideoEvent) error {
	ctx, wf, err := s.browserJobContext(ctx, token, id)
	if err != nil {
		return err
	}
	unlock := s.lockWorkflow(ctx, wf)
	defer unlock()
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		return err
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	owner, device, state, err := s.browserAuth(ctx, token)
	if err != nil {
		return err
	}
	i := browserJobIndex(state, id, device)
	if i < 0 {
		return ErrRunNotFound
	}
	j := &state.Jobs[i]
	if !validPoolAttempt(ctx, *j) {
		return ErrRunNotFound
	}
	if j.Batch != nil && j.Batch.SubmitAll && event.Phase == "submitting" {
		return batchGateError()
	}
	if err := s.validateBrowserBatchEvent(ctx, f, state, *j, event); err != nil {
		return err
	}
	if browserTerminal(*j) {
		return browserError("任务已结束，请刷新浏览器扩展")
	}
	if !browserTransition(j.Phase, event.Phase) {
		return browserError("任务状态冲突，请重新同步")
	}
	if j.Phase == "attention" && browserResultReady(*j) && (event.Phase == "accepted" || event.Phase == "downloading") && !event.ResumeDelivery && event.Delivery == nil {
		return browserError("成片传输已暂停，请更新浏览器扩展后继续检查")
	}
	if j.Phase == "attention" && event.Phase == "downloading" && !browserResultReady(*j) {
		return browserError("请先确认原任务已生成完成")
	}
	if !validBrowserDelivery(event.Delivery) || event.Delivery != nil && event.Phase != "downloading" {
		return browserError("无效的成片传输进度")
	}
	if event.Phase == "attention" && event.SessionURL == "" && poolAccountFailure(&state, j, event.ErrorCode) {
		return s.saveBrowserState(ctx, owner, state)
	}
	if j.Pool && (event.Phase == "attention" || event.Phase == "failed" && event.ErrorCode == "quota_exhausted") {
		for k := range state.Devices {
			if state.Devices[k].ID == device && state.Devices[k].Pool != nil {
				a := state.Devices[k].Pool
				switch event.ErrorCode {
				case "login", "verification", "model_access":
					a.BlockedReason, a.BlockedUntil = event.ErrorCode, ""
				case "quota_exhausted":
					_, next := poolCalendar(time.Now())
					a.BlockedReason, a.BlockedUntil = event.ErrorCode, next.Format(time.RFC3339)
				}
			}
		}
	}
	if event.Phase == "preparing" && (j.SubmissionStarted || j.SessionURL != "" || j.ErrorCode == "uncertain") {
		return browserError("提交结果待确认，禁止重复提交")
	}
	if j.Pool && event.Phase == "submitting" && !j.SubmissionStarted {
		for _, d := range state.Devices {
			if d.ID == device && d.Pool != nil && poolBlocked(*d.Pool, time.Now()) {
				return browserError("豆包账号当前不可继续提交，请核对原任务后等待账号恢复")
			}
		}
	}
	if event.SessionURL != "" {
		if !validBrowserSession(event.SessionURL) || (j.SessionURL != "" && j.SessionURL != event.SessionURL) {
			return browserError("任务页面与原任务不一致")
		}
		j.SessionURL = event.SessionURL
	}
	if (event.Phase == "accepted" || event.Phase == "generating" || event.Phase == "downloading") && j.SessionURL == "" {
		return browserError("缺少原任务页面，不能确认提交成功")
	}
	if j.Pool && (event.Phase == "accepted" || event.Phase == "generating") {
		for k := range state.Devices {
			d := &state.Devices[k]
			if d.ID == device && d.Pool != nil && d.Pool.BlockedReason == "quota_exhausted" && !poolBlocked(*d.Pool, time.Now()) {
				d.Pool.BlockedReason, d.Pool.BlockedUntil = "", ""
			}
		}
	}
	if !validBrowserPreparation(event.Preparation, len(j.References)) {
		return browserError("无效的准备进度")
	}
	if !browserReferenceTimingsMatch(*j, event.Preparation) {
		return browserError("素材耗时诊断与原任务不一致")
	}
	event.Preparation = mergeBrowserPreparation(j.Preparation, event.Preparation)
	if err := applyBrowserTarget(j, event); err != nil {
		return err
	}
	if event.ErrorCode == "content_review" && (event.Phase != "failed" || !j.SubmissionStarted) {
		return browserError("尚未确认原视频的审核结果")
	}
	if event.ErrorCode == "content_review" && j.RetryOf != "" && (j.Target == nil || j.Target.GenerationKey == j.RetryGenerationKey) {
		return browserError("仍是上次审核结果，请继续检查原视频节点")
	}
	retried := false
	if event.Retries != 0 {
		// 只接受已提交批次任务在原节点的累计重试次数，且只增不减。
		if j.Batch == nil || j.Batch.RetryTarget <= 0 || !j.SubmissionStarted || event.Retries < 0 || event.Retries > batchRetryLimit || event.Phase != "accepted" && event.Phase != "generating" && event.Phase != "attention" {
			return browserError("无效的自动重试记录")
		}
		if event.Retries > j.Batch.Retries {
			j.Batch.Retries, retried = event.Retries, true
			if event.Phase == "generating" && event.GenerationPercent == nil {
				j.GenerationPercent = nil
			}
		}
	}
	if event.GenerationPercent != nil {
		if event.Phase != "generating" || !validBrowserPercent(event.GenerationPercent) {
			return browserError("无效的视频生成进度")
		}
		if !retried && j.Phase == "generating" && j.GenerationPercent != nil && *j.GenerationPercent == *event.GenerationPercent {
			return nil
		}
		value := *event.GenerationPercent
		j.GenerationPercent = &value
	}
	if event.Phase == "attention" || event.Phase == "failed" {
		if browserMessages[event.ErrorCode] == "" {
			return browserError("无效的任务提示")
		}
		j.ErrorCode = event.ErrorCode
	} else {
		j.ErrorCode = ""
	}
	j.Preparation = event.Preparation
	if event.ResumeDelivery && (event.Phase == "accepted" || event.Phase == "downloading") {
		j.DeliveryStartedAt = time.Now().UTC().Format(time.RFC3339Nano)
	}
	if event.Phase == "downloading" && j.Phase != "downloading" && event.Delivery == nil {
		j.Delivery = nil
	}
	if event.Delivery != nil {
		delivery := *event.Delivery
		delivery.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
		j.Delivery = &delivery
	}
	j.Phase = event.Phase
	if j.Batch != nil {
		if event.Phase == "prepared" {
			j.Batch.Prepared = true
			j.Batch.Command = "wait"
		}
		if event.Phase == "verified" {
			j.Batch.Verified = true
			j.Batch.Command = "wait"
		}
	}
	if event.Phase == "submitting" {
		markBrowserSubmitting(&state, j, device)
	}
	j.Revision++
	st := j.Run.States[j.NodeID]
	st.Error = ""
	if j.Phase == "attention" {
		st.VideoProgress = &contract.VideoProgressDTO{Phase: "browser_" + j.ErrorCode, Kind: "stage", Progress: 10}
		st.Error = browserJobMessage(*j)
	} else {
		st.VideoProgress = browserVideoProgress(j.Phase, j.GenerationPercent)
		if j.Phase == "downloading" {
			st.VideoProgress.Label = browserDeliveryLabel(*j)
		}
	}
	if st.VideoProgress != nil && (j.Phase == "preparing" || j.Phase == "attention") {
		st.VideoProgress.Label = browserPreparationLabel(*j)
	}
	if label := browserRetryLabel(*j); st.VideoProgress != nil && label != "" {
		st.VideoProgress.Label = label
	}
	if j.Phase == "failed" {
		st.Status = "failed"
		st.Error = browserJobMessage(*j)
		if j.ErrorCode == "content_review" {
			st.VideoFailureCode = "content_review"
			if browserReviewRetryable(*j) {
				st.VideoRetryRunID = j.ID
			}
		}
		j.Run.Status = "failed"
		j.Run.FinishedAt = nowStr()
	}
	j.Run.States[j.NodeID] = st
	if err := s.saveBrowserState(ctx, owner, state); err != nil {
		return err
	}
	if browserTerminal(*j) {
		if err := s.publishBrowserVideo(ctx, j); err != nil {
			return err
		}
		return s.saveBrowserState(ctx, owner, state)
	}
	return nil
}

func (s *service) CompleteBrowserVideo(ctx context.Context, token, id string, data []byte) error {
	ctx, wf, err := s.browserJobContext(ctx, token, id)
	if err != nil {
		return err
	}
	unlock := s.lockWorkflow(ctx, wf)
	defer unlock()
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	owner, device, state, err := s.browserAuth(ctx, token)
	if err != nil {
		return err
	}
	i := browserJobIndex(state, id, device)
	if i < 0 {
		return ErrRunNotFound
	}
	j := &state.Jobs[i]
	if !validPoolAttempt(ctx, *j) {
		return ErrRunNotFound
	}
	if j.Phase == "done" && j.Published {
		return nil
	}
	if !browserResultReady(*j) {
		return browserError("任务尚未确认生成完成，不能回传文件")
	}
	if j.ResultAssetID == "" {
		// Accept MP4 containers only. HTML error bodies and arbitrary downloads
		// must never become a playable canvas result.
		if len(data) < 16 || len(data) > 200<<20 || string(data[4:8]) != "ftyp" {
			return browserError("视频文件无效，请重新回传 MP4 文件")
		}
		if s.assetSink == nil {
			return browserError("视频存储暂不可用")
		}
		j.Phase = "saving"
		j.Revision++
		if err := s.saveBrowserState(ctx, owner, state); err != nil {
			return err
		}
		name := contract.GeneratedAssetName(j.Title, "video/mp4", "result.mp4")
		assetID, savedName, err := s.assetSink.SaveAsset(ctx, "工作流产物", name, data)
		if err != nil {
			return err
		}
		j.ResultAssetID, j.ResultName = assetID, savedName
		if err := s.saveBrowserState(ctx, owner, state); err != nil {
			return err
		}
	}
	st := j.Run.States[j.NodeID]
	st.Status = "done"
	st.Error = ""
	st.Output = j.ResultName
	st.OutputAssetID = j.ResultAssetID
	st.OutputMime = "video/mp4"
	st.GenerationID = j.ID + ":" + j.NodeID
	st.Queue = nil
	st.VideoProgress = contract.VideoStage("done")
	if started, e := time.Parse(time.RFC3339, j.Run.StartedAt); e == nil {
		st.DurationMs = time.Since(started).Milliseconds()
	}
	j.Run.States[j.NodeID] = st
	j.Run.Status = "done"
	j.Run.FinishedAt = nowStr()
	j.Phase = "done"
	j.ErrorCode = ""
	j.Revision++
	if err := s.saveBrowserState(ctx, owner, state); err != nil {
		return err
	}
	if err := s.publishBrowserVideo(ctx, j); err != nil {
		return err
	}
	return s.saveBrowserState(ctx, owner, state)
}

func (s *service) BrowserUploadCheck(ctx context.Context, token, id string) error {
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	_, device, state, err := s.browserAuth(ctx, token)
	if err != nil {
		return err
	}
	i := browserJobIndex(state, id, device)
	if i < 0 || !validPoolAttempt(ctx, state.Jobs[i]) {
		return ErrRunNotFound
	}
	if !browserResultReady(state.Jobs[i]) {
		return browserError("任务尚未准备好回传")
	}
	return nil
}

// Workflow lock is held. Repeated publication is safe after a lost response or
// server restart; archiveNodeResults keys results by stable generation ID.
func (s *service) publishBrowserVideo(ctx context.Context, j *domain.BrowserVideoJob) error {
	if j.Published {
		return nil
	}
	if err := s.finishBrowserPoolBilling(ctx, j); err != nil {
		return err
	}
	f, err := s.repo.Load(ctx, j.WorkflowID)
	if err != nil {
		return err
	}
	archiveNodeResults(&f.Workflow, []RunDTO{j.Run})
	for i := range f.Workflow.Nodes {
		if f.Workflow.Nodes[i].ID == j.NodeID && j.Phase == "done" {
			f.Workflow.Nodes[i].ResultCurrentID = ""
		}
	}
	runs := []RunDTO{j.Run}
	for _, r := range f.Runs {
		if r.ID != j.ID && len(runs) < maxRunHistory {
			runs = append(runs, r)
		}
	}
	f.LastRun = &j.Run
	f.Runs = runs
	if err := s.repo.Store(ctx, f); err != nil {
		return err
	}
	j.Published = true
	return nil
}

func (s *service) stopBrowserVideo(ctx context.Context, wf, id string) error {
	u, err := workflowUser(ctx)
	if err != nil {
		return err
	}
	if ctxutil.IsReadOnly(ctx) {
		return ErrUnauthorized
	}
	unlock := s.lockWorkflow(ctx, wf)
	defer unlock()
	// 旧单项停止入口也须落盘批次结束意图，避免取消后整批屏障永久等它。
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		return err
	}
	if f.VideoBatch != nil && f.VideoBatch.Batch.Mode == browserBatchMode {
		for _, item := range f.VideoBatch.Batch.Items {
			if item.RunID == id {
				_, err = s.controlPreparedVideoBatch(ctx, f, domain.VideoBatchAction{ID: f.VideoBatch.Batch.ID, Action: "stop-item", NodeID: item.NodeID}, u)
				return err
			}
		}
	}
	s.browserMu.Lock()
	defer s.browserMu.Unlock()
	storeOwner, state, err := s.browserUserJobState(ctx, u.ID, id)
	if err != nil {
		return err
	}
	i := browserJobIndex(state, id, "")
	if i < 0 || state.Jobs[i].WorkflowID != wf {
		return ErrRunNotFound
	}
	j := &state.Jobs[i]
	if browserTerminal(*j) {
		return nil
	}
	j.Phase = "stopped"
	j.Revision++
	j.Run.Status = "stopped"
	j.Run.FinishedAt = nowStr()
	st := j.Run.States[j.NodeID]
	st.Status = "idle"
	st.Queue = nil
	st.VideoProgress = nil
	st.Error = ""
	j.Run.States[j.NodeID] = st
	j.Run.Logs = append(j.Run.Logs, LogEntry{Time: time.Now().Format("15:04:05"), Level: "info", Message: "已停止本站等待；已提交的个人账号任务请在原网页取消"})
	if err := s.saveBrowserState(ctx, storeOwner, state); err != nil {
		return err
	}
	if err := s.publishBrowserVideo(ctx, j); err != nil {
		return fmt.Errorf("保存停止状态: %w", err)
	}
	return s.saveBrowserState(ctx, storeOwner, state)
}
