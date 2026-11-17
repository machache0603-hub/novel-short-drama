// Package publicerr defines site-owned messages for untrusted generation errors.
// Raw diagnostics belong in private usage records, never in a public response.
//
// 通用文案与前端共用 site_messages.json（前端直接导入），这里的常量由 message_test.go 绑定到该文件；
// “内容检查”与图片目录 image_notices.json 的 content.message 为同一句，避免同一失败显示两种说法。
package publicerr

import "strings"

const (
	Unavailable = "本站生成服务暂不可用，请稍后重试或联系客服。"
	Parameters  = "生成参数或参考素材不符合当前模型要求，请检查后重试。"
	Model       = "当前模型暂不可用，请重新选择模型或联系本站客服。"
	Uncertain   = "本站暂未确认任务结果，请稍后查看任务状态或联系客服，勿重复提交。"
	Busy        = "本站生成服务繁忙，请稍后重试。"
	Timeout     = "本站生成服务响应超时，请稍后查看任务状态或联系客服。"
	Content     = "本次生成未通过内容检查，请检查提示词和参考素材，调整后重试。"
	Stopped     = "任务已停止。"
	Failed      = "本次生成未完成，请检查任务设置或联系本站客服。"
)

// Generation never returns a substring of an upstream message. It also handles
// old persisted errors, without rewriting history or influencing retry/billing.
func Generation(raw string) string {
	if raw == "" {
		return ""
	}
	for _, notice := range imageCatalog.Notices {
		if raw == notice.Message {
			return raw
		}
	}
	switch raw {
	case Unavailable, Parameters, Model, Uncertain, Busy, Timeout, Content, Stopped, Failed:
		return raw
	// This exact message is owned by the local wallet, not an upstream quota.
	case "可用余额不足，请充值或等待当前任务结算；待核对消费请联系管理员处理":
		return raw
	case "有已结束任务的费用待核对，暂不能提交费用未知的任务；已明确报价且可用余额足够的任务仍可提交，请联系管理员核对旧账单。":
		return raw
	}
	text := strings.ToLower(raw)
	contains := func(words ...string) bool {
		for _, word := range words {
			if strings.Contains(text, word) {
				return true
			}
		}
		return false
	}
	switch {
	case contains("勿重复", "不要重复", "受理情况", "结果待核对", "查询失败", "下载失败", "保存失败", "保存视频任务", "save video task output", "服务重启", "已中断"):
		return Uncertain
	// 内容拦截优先于状态码：部分上游用 403/400 返回审核拒绝。
	// “未通过内容检查”同时归类旧版已保存的通用文案（调整前措辞）。
	case contains("content_policy", "content_filter", "safety", "unsafe", "nsfw", "flagged", "inappropriate", "sensitive", "moderation", "审核", "敏感", "违规", "违禁", "不合规", "不安全", "风控", "未通过内容检查"):
		return Content
	case contains("insufficient", "quota", "余额", "额度", "unauthorized", "forbidden", "api key", "api_key", "token", "密钥", "鉴权") || statusCode(text, "401", "403"):
		return Unavailable
	case contains("context canceled", "context cancelled", "用户取消", "手动停止"):
		return Stopped
	case contains("rate limit", "rate_limit", "too many requests", "繁忙", "限流") || statusCode(text, "429"):
		return Busy
	case contains("timeout", "timed out", "deadline exceeded", "超时"):
		return Timeout
	case contains("invalid parameter", "invalid_parameter", "invalid argument", "参数", "参考图", "参考素材", "分辨率", "画幅", "时长", "提示词"):
		return Parameters
	default:
		return Failed
	}
}

// statusCode 只匹配独立出现的状态码，避免任务号、错误编号等十六进制串里
// 恰好含有 401/403/429 时被误判。
func statusCode(text string, codes ...string) bool {
	for _, code := range codes {
		for start := 0; ; {
			i := strings.Index(text[start:], code)
			if i < 0 {
				break
			}
			i += start
			end := i + len(code)
			if (i == 0 || !isCodeChar(text[i-1])) && (end == len(text) || !isCodeChar(text[end])) {
				return true
			}
			start = i + 1
		}
	}
	return false
}

func isCodeChar(c byte) bool { return c >= '0' && c <= '9' || c >= 'a' && c <= 'z' }

// API only replaces codes that can wrap driver/configuration details. Other
// business errors (login, local wallet, graph validation) keep their meaning.
func API(code int, message string) string {
	switch code {
	case 60016:
		return "视频模型配置不完整，请检查必填项。"
	case 60019:
		return "请先为视频任务选择可用模型。"
	case 60020, 60024:
		return Parameters
	case 60027:
		return Model
	default:
		return message
	}
}
