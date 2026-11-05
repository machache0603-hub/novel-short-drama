package app

import (
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"context"
	"fmt"
	"strings"
)

func (s *service) queuedImageReferences(ctx context.Context, refs []AttachmentDTO) ([]imagegen.ReferenceDTO, error) {
	result := make([]imagegen.ReferenceDTO, 0, len(refs))
	total := 0
	for _, ref := range refs {
		file, err := s.assets.ReadAsset(ctx, ref.AssetID)
		if err != nil {
			return nil, invalidImageConfiguration(fmt.Errorf("无法读取参考图"))
		}
		total += len(file.Data)
		if !strings.HasPrefix(file.Mime, "image/") || len(file.Data) >= 50<<20 || total >= 80<<20 {
			return nil, invalidImageConfiguration(fmt.Errorf("参考图格式无效或超过大小限制（单张小于 50MB，合计小于 80MB）"))
		}
		result = append(result, imagegen.ReferenceDTO{Name: ref.Name, Mime: file.Mime, Data: file.Data})
	}
	return result, nil
}
