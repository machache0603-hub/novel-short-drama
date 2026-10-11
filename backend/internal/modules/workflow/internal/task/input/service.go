// Package input 实现输入任务块：优先输出输入正文，无正文时使用提示词。
package input

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"fmt"
)

type Service = contract.Service
type service struct{}

func New() Service { return service{} }
func (service) Metadata(_ context.Context, req contract.RequestDTO) contract.MetadataDTO {
	return contract.MetadataDTO{SkipImages: true, StartMessage: fmt.Sprintf("「%s」开始执行(IO 节点,直通)", req.Title)}
}

func (service) Execute(ctx context.Context, req contract.RequestDTO) (contract.ResultDTO, error) {
	if err := ctx.Err(); err != nil {
		return contract.ResultDTO{}, fmt.Errorf("execute input task: %w", err)
	}
	output := req.Input
	if output == "" && !req.HasUpstream {
		output = req.Prompt
	}
	return contract.ResultDTO{Output: output}, nil
}
