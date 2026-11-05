package videoapi

import "backend/internal/pkg/publicerr"

// Project historical failures without changing persisted state or idempotency.
func publicTask(task Task) Task {
	if task.Error != nil {
		copy := *task.Error
		switch copy.Code {
		case "processing_interrupted", "task_interrupted", "result_unavailable":
			copy.Message = publicerr.Uncertain
		case "account_unavailable":
			copy.Message = "本站账户不可用，请联系客服。"
		default:
			copy.Message = publicerr.Generation(copy.Message)
		}
		task.Error = &copy
	}
	return task
}
