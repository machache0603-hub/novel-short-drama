package app

import (
	"context"
	"fmt"
	"math"
	"reflect"
	"slices"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

const canvasUsageLogVersion = 1

func canvasUsageID(owner int64, jobID string) string {
	return "ur_canvas_" + browserHash(fmt.Sprintf("%d:%s", owner, jobID))[:32]
}

func canvasUsagePhase(j domain.CanvasVideoJob) string {
	if canvasTerminal(j) && !j.Published {
		return "saving"
	}
	return j.Phase
}

func canvasUsageStatus(phase string) string {
	switch phase {
	case "queued":
		return "queued"
	case "attention", "review":
		return "paused"
	case "done":
		return "succeeded"
	case "failed":
		return "failed"
	case "stopped":
		return "cancelled"
	default:
		return "running"
	}
}

var canvasUsageLabels = map[string]string{
	"queued": "请求已接收，等待执行器领取", "preparing": "准备运行环境与参考素材",
	"submitting": "已保存生成提交意图，等待一次提交许可", "accepted": "生成请求已受理",
	"generating": "视频生成中", "downloading": "原任务成片已确认，正在回传",
	"saving": "正在保存任务结果", "done": "视频已保存到画布", "failed": "视频生成失败",
	"attention": "执行已暂停，等待处理", "review": "提交结果待核对",
	"stopped": "已结束本站等待；已提交的上游任务不会因此撤回",
}

var canvasUsageStages = map[string]string{
	"create_intent": "已保存工作区创建意图", "workspace_ready": "工作区已创建并确认",
	"node_intent": "已保存视频节点创建意图", "node_ready": "视频节点已创建并确认",
	"exec_intent": "已保存生成提交意图，等待一次提交许可",
	"accepted":    "生成请求已受理", "received": "原节点受理身份已核对",
}

func canvasUsageSnapshot(j domain.CanvasVideoJob, state domain.CanvasVideoState) *domain.CanvasUsage {
	u := &domain.CanvasUsage{ConnectionID: j.DeviceID, ReferenceCount: len(j.References), SubmissionGranted: j.WriteGrants["exec_intent"], Paused: j.Paused}
	if slices.Contains([]string{"none", "intent", "accepted", "unknown", "rejected"}, j.Submission) {
		u.Submission = j.Submission
	}
	for _, d := range state.Devices {
		if d.ID == j.DeviceID {
			u.ConnectionName = cleanUsageText(d.Name, nil)
			if d.Runtime == "electron" || d.Runtime == "chrome" {
				u.Runtime = d.Runtime
			}
			if validCanvasClientVersion(d.Version) {
				u.ClientVersion = d.Version
			}
			break
		}
	}
	if cp := j.Checkpoint; cp != nil {
		if _, ok := canvasUsageStages[cp.Stage]; ok {
			u.CheckpointStage = cp.Stage
		}
		for i, ref := range j.References {
			if i >= len(cp.References) {
				break
			}
			r := cp.References[i]
			if r.AssetID != ref.AssetID || r.ReferenceIndex != ref.ReferenceIndex || r.SHA256 != ref.SHA256 {
				continue
			}
			if slices.Contains([]string{"uploaded", "register_intent", "registered"}, r.Phase) {
				u.UploadedCount++
			}
			if r.Phase == "registered" {
				u.RegisteredCount++
			}
		}
		if canvasHasReceipt(cp) && u.SubmissionGranted {
			u.TaskIDs = cp.TaskIDs
		}
	}
	if j.Diagnostic != nil && j.Diagnostic.Valid() && (j.Diagnostic.Stage != "generation_poll" || canvasHasReceipt(j.Checkpoint) && u.SubmissionGranted) {
		u.Diagnostic = j.Diagnostic.Clone()
	}
	return u
}

func canvasUsageDiagnosticText(d *domain.CanvasVideoDiagnostic) string {
	if d == nil || !d.Valid() {
		return ""
	}
	stages := map[string]string{"workspace_create": "创建工作区", "workspace_read": "读取工作区", "reference_upload": "上传素材", "reference_register": "登记素材", "node_create": "创建视频节点", "generation_submit": "提交生成", "generation_poll": "查询生成结果"}
	text := ""
	if stage := stages[d.Stage]; stage != "" {
		text = "；失败阶段：" + stage
		if d.Stage == "reference_upload" && (d.UploadState == "upload_completed" || d.UploadState == "resume_requested" || d.UploadState == "resume_started" || d.UploadState == "resume_active") {
			text = "；上传观察阶段：" + stage
		}
	}
	if d.HTTPStatus != nil {
		text += fmt.Sprintf("；HTTP 状态：%d", *d.HTTPStatus)
	}
	if d.BusinessCode != nil {
		text += fmt.Sprintf("；业务码：%d", *d.BusinessCode)
	}
	if d.AssetStatus != nil {
		text += fmt.Sprintf("；素材状态：%d", *d.AssetStatus)
	}
	if d.TaskCode != nil {
		text += fmt.Sprintf("；任务码：%d", *d.TaskCode)
	}
	if d.AssetCode != nil {
		text += fmt.Sprintf("；素材码：%d", *d.AssetCode)
	}
	if d.ReferenceIndex != nil {
		text += fmt.Sprintf("；第 %d 份参考素材", *d.ReferenceIndex+1)
	}
	if state := canvasUploadStateLabel(d.UploadState); state != "" {
		text += "；上传诊断：" + state
	}
	if d.UploadCode != nil {
		text += fmt.Sprintf("；上传错误码：%d", *d.UploadCode)
	}
	return text + canvasUploadDiagnosticDetails(d) + canvasUploadHistoryText(d)
}

func canvasUploadStateLabel(state string) string {
	return map[string]string{"sdk_error": "上传 SDK 返回错误", "sdk_rejected": "上传调用未成功", "upload_auth": "上传授权获取失败", "upload_timeout": "等待上传回执超时", "upload_aborted": "上传已中断", "receipt_shape": "上传回执字段不完整", "receipt_dimensions": "上传回执尺寸不匹配", "receipt_unavailable": "未找到原上传回执或可继续的上传句柄", "journal_write_failed": "本机回执保存未成功", "resume_requested": "已请求核对原上传", "resume_started": "已确认原上传恢复运行", "resume_active": "原上传仍在运行，等待回执", "resume_missing": "原 SDK 上传任务已不在，无法续传", "resume_completed": "SDK 已结束但缺少成功回执", "resume_blocked": "原 SDK 上传任务已终止，无法续传", "resume_identity": "原 SDK 上传身份已变化，已保留记录", "resume_unsupported": "无法确认原 SDK 上传是否可恢复", "resume_noop": "未确认原上传恢复运行，已停止空等", "upload_completed": "原上传成功回执已确认"}[state]
}

func canvasUsageDuration(created, finished string) int64 {
	start, err := time.Parse(time.RFC3339Nano, created)
	if err != nil {
		return 0
	}
	end, err := time.Parse(time.RFC3339Nano, finished)
	if err != nil {
		return 0
	}
	return max(0, end.Sub(start).Milliseconds())
}

// 调用方持有 canvasMu；日志与任务先原子落盘，随后沿既有 UsageSyncPending 同步。
func canvasUsageRecord(ctx context.Context, owner int64, j domain.CanvasVideoJob, state domain.CanvasVideoState, now time.Time) domain.UsageRecord {
	phase := canvasUsagePhase(j)
	status := canvasUsageStatus(phase)
	old := j.UsageRecord
	r := domain.UsageRecord{ID: canvasUsageID(owner, j.ID), UserID: owner, UserName: fmt.Sprintf("用户 #%d", owner), Kind: "video", Title: cleanUsageText(j.Title, nil), Model: "seedance-2.0-fast", Provider: "豆包画布协议", WorkflowID: j.WorkflowID, NodeID: j.NodeID, RunID: j.ID, ExecutionMode: "canvas_protocol_personal", CreatedAt: j.Run.StartedAt}
	if old != nil {
		r = *old
		// 已发布终态不因心跳、连接改名、升级或移除而改写审计。
		if canvasTerminal(j) && j.Published && old.Status == status && old.Progress != nil && old.Progress.Phase == "canvas_"+phase {
			return r
		}
		if old.Canvas == nil {
			expectedError := ""
			if status == "paused" || status == "failed" {
				expectedError = canvasReasons[j.Reason]
			}
			progress := canvasJobProgress(j)
			if phase != j.Phase {
				progress = canvasProgress(phase, j.Reason)
			}
			// 旧记录只有发生原本就会保存的状态变化时，才从当前观察点开始记日志。
			if old.Status == status && old.Progress != nil && old.Progress.Phase == "canvas_"+phase && old.Progress.Label == progress.Label && old.Error == expectedError {
				return r
			}
		}
		r.Events = append([]domain.UsageEvent(nil), old.Events...)
	}
	stamp := now.UTC().Format(time.RFC3339Nano)
	newRequest := old == nil && j.Phase == "queued" && j.Revision <= 1
	partial := old != nil && old.Canvas == nil || old == nil && !newRequest
	if newRequest {
		r.RequestID = ctxutil.RequestID(ctx)
	}
	if u, ok := ctxutil.CurrentUser(ctx); ok && u.ID == owner && u.Name != "" {
		r.UserName = cleanUsageText(u.Name, nil)
	}
	r.Status, r.Error, r.FinishedAt, r.InternalReason = status, "", "", ""
	if canvasReasons[j.Reason] != "" {
		r.InternalReason = j.Reason
		if status == "paused" || status == "failed" {
			r.Error = canvasReasons[j.Reason]
		}
	}
	if status == "succeeded" || status == "failed" || status == "cancelled" {
		r.FinishedAt = j.Run.FinishedAt
		r.DurationMs = canvasUsageDuration(r.CreatedAt, r.FinishedAt)
	}
	label := canvasUsageLabels[phase]
	if phase == "preparing" && len(j.References) > 0 {
		label = canvasJobProgress(j).Label
	}
	if r.Error != "" {
		label += "：" + r.Error
	}
	progress := &domain.UsageProgress{Phase: "canvas_" + phase, Label: label, UpdatedAt: stamp}
	if estimate := canvasEstimatedProgress(j, now); estimate != nil {
		progress.Percent = &estimate.Progress
		progress.GenerationStartedAt, progress.GenerationElapsedMs, progress.GenerationAverageMs = estimate.GenerationStartedAt, estimate.GenerationElapsedMs, estimate.GenerationAverageMs
	} else if phase == "generating" && j.Reason == "" && canvasHasReceipt(j.Checkpoint) && j.GenerationPercent != nil && !math.IsNaN(*j.GenerationPercent) && !math.IsInf(*j.GenerationPercent, 0) && *j.GenerationPercent >= 0 && *j.GenerationPercent <= 100 {
		value := *j.GenerationPercent
		progress.Percent = &value
	}
	if phase == "done" {
		value := float64(100)
		progress.Percent = &value
	}
	u := canvasUsageSnapshot(j, state)
	u.LogVersion = canvasUsageLogVersion
	var previous *domain.CanvasUsage
	if old != nil {
		previous = old.Canvas
	}
	phaseChanged := old == nil || old.Progress == nil || old.Progress.Phase != progress.Phase
	if previous != nil {
		u.LoggedPercent = previous.LoggedPercent
		if !phaseChanged {
			u.ConnectionName, u.Runtime, u.ClientVersion = previous.ConnectionName, previous.Runtime, previous.ClientVersion
		}
	}
	messages := []string{}
	add := func(message string) {
		if message != "" && !slices.Contains(messages, message) {
			messages = append(messages, message)
		}
	}
	if newRequest && j.RetrySource != nil {
		add("用户选择原节点重试；沿用原提交稿和素材登记，不重新上传素材")
	}
	if phaseChanged || partial || old != nil && (r.Error != old.Error || r.InternalReason != old.InternalReason) || previous != nil && !reflect.DeepEqual(previous.Diagnostic, u.Diagnostic) {
		add(label + canvasUsageDiagnosticText(u.Diagnostic))
	}
	if previous == nil || previous.CheckpointStage != u.CheckpointStage {
		add(canvasUsageStages[u.CheckpointStage])
	}
	if j.RetrySource == nil && u.ReferenceCount > 0 && (previous == nil && u.UploadedCount > 0 || previous != nil && (previous.UploadedCount != u.UploadedCount || previous.RegisteredCount != u.RegisteredCount)) {
		add(fmt.Sprintf("素材上传已确认 %d/%d；登记已确认 %d/%d", u.UploadedCount, u.ReferenceCount, u.RegisteredCount, u.ReferenceCount))
	}
	if u.SubmissionGranted && (previous == nil || !previous.SubmissionGranted) {
		add("已获得一次生成提交许可；不代表上游已受理")
	}
	if previous != nil && previous.Paused != u.Paused {
		if u.Paused {
			add("已暂停后续执行许可；已受理任务继续核对原结果")
		} else {
			add("已继续后续执行许可")
		}
	}
	// 百分比来自原节点；跨越十个百分点才追加日志，实时进度仍保留精确值。
	if progress.Percent != nil && phase == "generating" && (u.LoggedPercent == nil || math.Floor(*progress.Percent/10) > math.Floor(*u.LoggedPercent/10)) {
		value := *progress.Percent
		u.LoggedPercent = &value
		if progress.GenerationStartedAt != "" {
			add(fmt.Sprintf("生成进度时间估算 %.0f%%", value))
		} else {
			add(fmt.Sprintf("原页面生成进度 %.1f%%", value))
		}
	}
	if partial {
		r.Historical = true
		if len(messages) > 0 {
			messages[0] = "从当前状态开始记录；较早阶段日志未保存。" + messages[0]
		}
	}
	level := "info"
	if status == "failed" {
		level = "error"
	} else if status == "paused" || status == "cancelled" {
		level = "warning"
	}
	for _, message := range messages {
		r.Events = append(r.Events, domain.UsageEvent{Time: stamp, Level: level, Message: message})
	}
	if len(r.Events) > 256 {
		r.Events = r.Events[len(r.Events)-256:]
	}
	if old != nil && old.Progress != nil && old.Progress.Phase == "canvas_queued" && phase == "preparing" && r.StartedAt == "" {
		r.StartedAt = stamp
	}
	if old != nil && old.Progress != nil && old.Progress.Phase == progress.Phase && old.Progress.Label == progress.Label && reflect.DeepEqual(old.Progress.Percent, progress.Percent) && len(messages) == 0 {
		progress.UpdatedAt = old.Progress.UpdatedAt
	}
	r.Progress, r.Canvas = progress, u
	return r
}

// 仅管理员详情调用。旧任务只投影已有快照，不补造事件、不保存、不触发任务恢复。
func (s *service) attachCanvasUsage(ctx context.Context, r *domain.UsageRecord) error {
	projectCanvasUsageEstimate(r, time.Now())
	canvasMu := &s.canvasAccount(r.UserID).mu
	if s.canvasVideos == nil || r.Canvas != nil || r.ExecutionMode != "canvas_protocol_personal" || r.UserID <= 0 || r.ID != canvasUsageID(r.UserID, r.RunID) {
		return nil
	}
	canvasMu.Lock()
	defer canvasMu.Unlock()
	state, err := s.loadCanvasState(ctx, r.UserID)
	if err != nil {
		return err
	}
	index := canvasJobIndex(state, r.RunID, "")
	if index < 0 {
		return nil
	}
	j := state.Jobs[index]
	if j.WorkflowID != r.WorkflowID || j.NodeID != r.NodeID {
		return nil
	}
	r.Canvas = canvasUsageSnapshot(j, state)
	r.Canvas.SnapshotOnly = true
	if canvasReasons[j.Reason] != "" {
		r.InternalReason = j.Reason
	}
	return nil
}
