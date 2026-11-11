package app

import (
	"backend/internal/modules/workflow/domain"
	"fmt"
)

var browserPreparationSteps = map[string]string{
	"prepare-native-draft": "准备并核对节点草稿",
	"plan-node":            "准备视频节点", "create-planned-node": "创建视频节点", "recover-planned-node": "恢复原视频节点",
	"rename-node": "同步视频名称", "verify-name": "核对视频名称", "verify-batch": "核对整批草稿",
	"execution-window": "检查执行窗口",
	"retry-node":       "核对原视频节点", "reset-retry-references": "更新原节点参考图",
	"direct-metadata": "服务器检查素材", "direct-prepare": "准备素材上传", "direct-upload": "服务器直传素材", "direct-commit": "确认素材上传", "direct-bind": "关联任务参考图", "direct-release": "清理上传授权",
	"read-reference": "读取参考图", "decode-reference": "检查参考图文件", "transfer-reference": "传输参考图",
	"stage-reference": "准备参考图传输", "append-reference": "传输参考图", "upload-reference": "上传参考图", "check-reference": "确认参考图上传", "open-reference-upload": "打开参考图上传入口",
	"check-task": "核对任务状态", "save-checkpoint": "保存任务进度", "check-canvas": "核对画布", "create-node": "创建视频节点", "recover-node": "恢复原视频节点",
	"configure": "设置视频参数", "select-video-node": "展开视频输入框", "check-video-parameters": "核对视频参数", "select-video-model": "选择视频模型", "model-access": "核对模型权限",
	"open-video-parameters": "打开视频参数", "select-video-ratio": "设置画幅", "select-video-duration": "设置时长", "verify-video-parameters": "核对视频参数", "prepare-prompt": "填写提示词", "verify": "核对提交内容", "commit": "提交视频请求",
	"submit-all":       "整批同时提交",
	"shared-reference": "等待共享参考图",
}

func validBrowserPreparation(p *domain.BrowserVideoPreparation, references int) bool {
	if p == nil {
		return true
	}
	return (p.Step == "" || browserPreparationSteps[p.Step] != "") && p.ReferenceNumber >= 0 && p.ReferenceNumber <= references && p.ReceivedBytes >= 0 && p.TotalBytes >= 0 && p.ReceivedBytes <= 30<<20 && p.TotalBytes <= 30<<20 && (p.TotalBytes == 0 || p.ReceivedBytes <= p.TotalBytes)
}

func browserPreparationLabel(j domain.BrowserVideoJob) string {
	p := j.Preparation
	if p == nil {
		if j.Phase == "attention" {
			return browserJobMessage(j)
		}
		return ""
	}
	label := browserPreparationSteps[p.Step]
	if p.ReferenceNumber > 0 {
		label = fmt.Sprintf("第 %d/%d 张参考图 · %s", p.ReferenceNumber, len(j.References), label)
	}
	if j.Phase == "attention" {
		if label != "" {
			label += "："
		}
		return label + browserJobMessage(j)
	}
	if p.ReceivedBytes > 0 {
		label += fmt.Sprintf("（已读取 %.1f MB", float64(p.ReceivedBytes)/(1<<20))
		if p.TotalBytes > 0 {
			label += fmt.Sprintf(" / %.1f MB", float64(p.TotalBytes)/(1<<20))
		}
		label += "）"
	}
	return label
}
