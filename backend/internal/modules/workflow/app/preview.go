package app

import "backend/internal/modules/workflow/domain"

// Preview definitions contain only idle nodes. Presentation fixtures live in
// the client; reject writes and execution before admitting or charging a task.
var ErrWorkflowPreview = domain.ErrNodeWorkflowPreview
