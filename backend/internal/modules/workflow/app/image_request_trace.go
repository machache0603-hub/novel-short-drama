package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"fmt"
)

// Request diagnostics are separate from billing and task state. Only controlled
// labels and numeric transport metadata reach usage logs; never provider text,
// credentials, URLs or the serialized prompt/reference images.
func withImageRequestTrace(ctx context.Context, trace *usageTrace) context.Context {
	if trace == nil {
		return ctx
	}
	return contract.WithImageTaskRequestObserver(ctx, func(event contract.ImageTaskRequestEvent) {
		phase := "提交"
		switch event.Phase {
		case "submit":
		case "poll":
			phase = "查询"
		default:
			return
		}
		reason := "请求暂时异常"
		switch event.Reason {
		case "http_error":
			reason = "服务商临时响应异常"
		case "timeout":
			reason = "请求等待超时"
		case "dns":
			reason = "域名解析失败"
		case "connection":
			reason = "网络连接失败"
		case "network_error":
			reason = "网络传输中断"
		case "response_read":
			reason = "响应读取中断"
		case "response_invalid":
			reason = "响应格式无效"
		}
		if event.HTTPStatus >= 100 && event.HTTPStatus <= 599 {
			reason += fmt.Sprintf("（HTTP %d）", event.HTTPStatus)
		}
		message := fmt.Sprintf("图片任务%s第 %d 次请求未完成：%s；本次耗时 %.1f 秒", phase, max(1, event.Attempt), reason, max(0, event.Elapsed.Seconds()))
		if event.Phase == "submit" {
			written := "请求尚未完整写出"
			if event.RequestWritten {
				written = "请求已完整写出"
			}
			message += fmt.Sprintf("；请求体 %d 字节，%s", max(0, event.BodyBytes), written)
		}
		message += fmt.Sprintf("；%.1f 秒后继续原请求，不新建生成任务", max(0, event.RetryDelay.Seconds()))
		// event deliberately has no error return: a diagnostic write failure
		// must not change the driver's original request or its retry outcome.
		trace.event("warn", message)
	})
}
