package app

import (
	"fmt"
	"reflect"

	"backend/internal/modules/workflow/domain"
)

func canvasUploadDiagnosticMatches(j domain.CanvasVideoJob, d *domain.CanvasVideoDiagnostic) bool {
	if d != nil {
		for _, timing := range d.ReferenceTimings {
			if timing.ReferenceIndex >= len(j.References) {
				return false
			}
			ref := j.References[timing.ReferenceIndex]
			if ref.AssetID != timing.AssetID || ref.SHA256 != timing.SHA256 || ref.Size != timing.Bytes {
				return false
			}
		}
	}
	if d == nil || d.Stage != "reference_upload" {
		return true
	}
	if d.UploadStage == "" && d.UploadError == "" && d.UploadRevision == nil && d.UploadSDKStatus == nil && d.UploadFirst == nil && d.UploadHistory == nil {
		return true
	}
	if d.ReferenceIndex != nil && *d.ReferenceIndex >= len(j.References) {
		return false
	}
	if d.UploadRevision != nil && *d.UploadRevision > j.ReferenceRecovery {
		return false
	}
	observations := append([]domain.CanvasUploadObservation{}, d.UploadHistory...)
	if d.UploadFirst != nil {
		observations = append(observations, *d.UploadFirst)
	}
	for _, o := range observations {
		if o.ReferenceIndex == nil || *o.ReferenceIndex >= len(j.References) || o.Revision == nil || *o.Revision > j.ReferenceRecovery {
			return false
		}
	}
	return true
}

func canvasMergeUploadDiagnostic(previous, next *domain.CanvasVideoDiagnostic) *domain.CanvasVideoDiagnostic {
	if next == nil {
		return nil
	}
	out := next.Clone()
	if previous != nil {
		out.ReferenceTimings = domain.MergeReferenceTimings(previous.ReferenceTimings, next.ReferenceTimings)
	}
	if previous == nil || !previous.Valid() || previous.Stage != "reference_upload" || next.Stage != "reference_upload" {
		return out
	}
	if previous.UploadFirst != nil {
		out.UploadFirst = previous.UploadFirst.Clone()
	}
	history := []domain.CanvasUploadObservation{}
	for _, observation := range previous.UploadHistory {
		history = append(history, *observation.Clone())
	}
	for _, observation := range next.UploadHistory {
		found := false
		for _, old := range history {
			if reflect.DeepEqual(old, observation) {
				found = true
				break
			}
		}
		if !found {
			history = append(history, *observation.Clone())
		}
	}
	if len(history) > 8 {
		history = history[len(history)-8:]
	}
	if len(history) > 0 {
		out.UploadHistory = history
	}
	return out
}

func canvasUploadStageLabel(stage string) string {
	return map[string]string{"routing": "选择上传线路", "checksum": "校验文件", "prepare": "申请上传地址", "initialize": "初始化分片", "transfer": "传输文件", "merge": "合并分片", "commit": "确认上传结果", "browser": "浏览器准备"}[stage]
}

func canvasUploadErrorLabel(class string) string {
	return map[string]string{"transport": "未收到有效 HTTP 响应", "timeout": "上传等待超时", "authorization": "上传授权或权限异常", "timestamp": "上传请求时间异常", "rate_limit": "上传请求受到限流", "server": "上传服务暂不可用", "file_read": "SDK 读取文件失败", "result": "上传结果不符合预期", "cancelled": "上传已中断", "unknown": "详细原因尚不明确"}[class]
}

func canvasUploadDiagnosticDetails(d *domain.CanvasVideoDiagnostic) string {
	if d == nil || !d.Valid() || d.Stage != "reference_upload" {
		return ""
	}
	text := ""
	if label := map[string]string{"checkpoint_save": "检查点保存未确认", "event_report": "任务状态上报未确认", "receipt_save": "上传回执保存未确认", "diagnostic_save": "诊断记录保存未确认"}[d.FailureSource]; label != "" {
		text += "；首次失败来源：" + label
	}
	if label := canvasUploadStageLabel(d.UploadStage); label != "" {
		text += "；上传子阶段：" + label
	}
	if label := canvasUploadErrorLabel(d.UploadError); label != "" {
		text += "；错误分类：" + label
	}
	if d.UploadFirst != nil && d.UploadFirst.Code != nil && (d.UploadCode == nil || *d.UploadCode != *d.UploadFirst.Code) {
		text += fmt.Sprintf("；首次第 %d 份素材上传错误码：%d", *d.UploadFirst.ReferenceIndex+1, *d.UploadFirst.Code)
		if d.UploadFirst.HTTPStatus != nil {
			text += fmt.Sprintf("（HTTP %d）", *d.UploadFirst.HTTPStatus)
		}
	}
	return text
}

func canvasUploadHistoryText(d *domain.CanvasVideoDiagnostic) string {
	if d == nil || !d.Valid() || d.Stage != "reference_upload" {
		return ""
	}
	text := ""
	if first := d.UploadFirst; first != nil {
		text += fmt.Sprintf("；首次上传异常：第 %d 份，%s", *first.ReferenceIndex+1, canvasUploadStateLabel(first.State))
		if label := canvasUploadStageLabel(first.Stage); label != "" {
			text += "，" + label
		}
		if first.HTTPStatus != nil {
			text += fmt.Sprintf(" HTTP %d", *first.HTTPStatus)
		}
		if first.Code != nil {
			text += fmt.Sprintf(" 码 %d", *first.Code)
		}
	}
	for _, o := range d.UploadHistory {
		text += fmt.Sprintf("；第 %d 份/继续许可 %d：%s", *o.ReferenceIndex+1, *o.Revision, canvasUploadStateLabel(o.State))
		if o.HTTPStatus != nil {
			text += fmt.Sprintf(" HTTP %d", *o.HTTPStatus)
		}
		if o.Code != nil {
			text += fmt.Sprintf(" 码 %d", *o.Code)
		}
	}
	return text
}
