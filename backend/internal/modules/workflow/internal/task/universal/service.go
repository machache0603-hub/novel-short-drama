// Package universal 实现万能任务块，支持直接输入、AI 处理和输出给下游。
package universal

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"fmt"
)

// Generator 由任务消费方定义，外层适配现有文本/视觉模型，不反向依赖 workflow。
type Generator interface {
	Name() string
	Generate(ctx context.Context, instruction, input string, images []contract.MediaInputDTO) (contract.ResultDTO, error)
}
type Service = contract.Service
type service struct{ generator Generator }

func New(generator Generator) Service { return service{generator: generator} }
func (s service) Metadata(_ context.Context, req contract.RequestDTO) contract.MetadataDTO {
	return contract.MetadataDTO{StartMessage: fmt.Sprintf("「%s」开始执行(接入 %s)", req.Title, s.generator.Name())}
}

func (s service) Execute(ctx context.Context, req contract.RequestDTO) (contract.ResultDTO, error) {
	if err := ctx.Err(); err != nil {
		return contract.ResultDTO{}, fmt.Errorf("execute universal task: %w", err)
	}
	instruction := contract.BuildInstruction(req.Instructions, req.Prompt, req.Memory, req.ReferenceText)
	result, err := s.generator.Generate(ctx, instruction, req.Input, req.Images)
	if err != nil {
		return result, fmt.Errorf("execute universal task: %w", err)
	}
	return result, nil
}
