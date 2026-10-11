package app

import (
	"context"
	"fmt"

	"backend/internal/modules/workflow/execution"
	"backend/internal/pkg/ctxutil"
)

type workflowLocks = execution.Locks

// 只串行化同一用户的同一工作流；使用结束后回收锁条目。
func (s *service) lockWorkflow(ctx context.Context, id string) func() {
	u, _ := ctxutil.CurrentUser(ctx)
	key := fmt.Sprintf("%d:%s", u.ID, id)
	return s.persistence.Lock(key)
}
