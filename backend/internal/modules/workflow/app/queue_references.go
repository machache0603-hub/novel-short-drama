package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
)

// fixedImageReferences 在取得执行名额后重新鉴权读取受理时的同一批素材，并核对大小与 SHA256；
// 资产内容在排队期间被替换时拒绝执行，不悄悄改用新素材。
func (s *service) fixedImageReferences(ctx context.Context, refs []AttachmentDTO, fingerprints []imageReferenceFingerprint, limits contract.EffectiveImageReferenceLimits) ([]imagegen.ReferenceDTO, error) {
	result, err := s.queuedImageReferences(ctx, refs, limits)
	if err != nil || len(fingerprints) == 0 {
		return result, err
	}
	if len(fingerprints) != len(result) {
		return nil, invalidImageConfiguration(fmt.Errorf("参考图已变化，请重新提交"))
	}
	for i, ref := range result {
		sum := sha256.Sum256(ref.Data)
		if refs[i].AssetID != fingerprints[i].AssetID || int64(len(ref.Data)) != fingerprints[i].Size || hex.EncodeToString(sum[:]) != fingerprints[i].SHA256 {
			return nil, invalidImageConfiguration(fmt.Errorf("参考图内容已变化，请重新提交"))
		}
	}
	return result, nil
}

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
