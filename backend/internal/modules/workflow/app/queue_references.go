package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"context"
	"fmt"
	"strings"
)

func (s *service) queuedImageReferences(ctx context.Context, refs []AttachmentDTO, options ...contract.EffectiveImageReferenceLimits) ([]imagegen.ReferenceDTO, error) {
	limits := contract.DefaultImageReferenceLimits(contract.DefaultImageReferenceCount, false)
	if len(options) > 0 {
		limits = options[0]
	}
	result := make([]imagegen.ReferenceDTO, 0, len(refs))
	total := int64(0)
	for _, ref := range refs {
		file, err := s.assets.ReadAsset(ctx, ref.AssetID)
		if err != nil {
			return nil, invalidImageConfiguration(fmt.Errorf("无法读取参考图"))
		}
		total += int64(len(file.Data))
		if !strings.HasPrefix(file.Mime, "image/") {
			return nil, invalidImageConfiguration(fmt.Errorf("参考图格式无效"))
		}
		if err := limits.ImageReferenceBounds.Validate(len(refs), int64(len(file.Data)), total); err != nil {
			return nil, invalidImageConfiguration(err)
		}
		result = append(result, imagegen.ReferenceDTO{Name: ref.Name, Mime: file.Mime, Data: file.Data})
	}
	return result, nil
}
