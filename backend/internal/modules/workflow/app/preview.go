package app

import "backend/internal/pkg/errs"

// Preview definitions contain only idle nodes. Presentation fixtures live in
// the client; reject writes and execution before admitting or charging a task.
var ErrWorkflowPreview = errs.InvalidParam(60032, "这是任务块样式测试画布，仅供查看，不执行生成或保存编辑")
