package workflow

import (
	"context"

	"backend/internal/pkg/ctxutil"
)

func testWorkflowContext() context.Context {
	return ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
}
