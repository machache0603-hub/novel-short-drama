// Package media provides model-free reference media blocks.
package media

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"errors"
)

type service struct{}

func New() contract.Service { return service{} }
func (service) Metadata(_ context.Context, req contract.RequestDTO) contract.MetadataDTO {
	return contract.MetadataDTO{SkipAttachments: true, StartMessage: "读取素材「" + req.Title + "」"}
}
func (service) Execute(ctx context.Context, req contract.RequestDTO) (contract.ResultDTO, error) {
	if err := ctx.Err(); err != nil {
		return contract.ResultDTO{}, err
	}
	if len(req.Attachments) != 1 || (req.Attachments[0].Kind != "video" && req.Attachments[0].Kind != "audio") {
		return contract.ResultDTO{}, errors.New("素材块需要一个视频或音频文件")
	}
	return contract.ResultDTO{Output: "【素材】" + req.Attachments[0].Name}, nil
}
