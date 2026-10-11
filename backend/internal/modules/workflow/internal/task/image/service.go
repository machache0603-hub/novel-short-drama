// Package image 实现图片任务块：输出挂载清单，供下游按名称引用图片。
package image

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"errors"
	"fmt"
)

type Service = contract.Service
type service struct{}

func New() Service { return service{} }
func (service) Metadata(_ context.Context, req contract.RequestDTO) contract.MetadataDTO {
	return contract.MetadataDTO{SkipAttachments: true, StartMessage: fmt.Sprintf("「%s」开始执行(图片块,直通)", req.Title)}
}

func (service) Execute(ctx context.Context, req contract.RequestDTO) (contract.ResultDTO, error) {
	if err := ctx.Err(); err != nil {
		return contract.ResultDTO{}, fmt.Errorf("execute image task: %w", err)
	}
	var selected *contract.AttachmentDTO
	for i := range req.Attachments {
		if req.Attachments[i].Kind != "img" {
			continue
		}
		if selected != nil {
			return contract.ResultDTO{}, errors.New("图片块只能输出一张当前图片")
		}
		selected = &req.Attachments[i]
	}
	if selected == nil {
		return contract.ResultDTO{}, errors.New("尚未配置生图模型，请先上传或选择图片")
	}
	return contract.ResultDTO{Output: "【图片】" + selected.Name}, nil
}
