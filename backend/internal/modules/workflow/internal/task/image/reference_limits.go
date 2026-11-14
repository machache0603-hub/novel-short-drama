package image

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/image/image_tasks"
	xuetianai "backend/internal/modules/workflow/internal/task/image/xuetianai_com"
	"context"
	"fmt"
)

func ReferenceWireBytes(ctx context.Context, protocol string, ref ReferenceDTO, limits contract.EffectiveImageReferenceLimits) (int64, error) {
	switch Protocol(protocol) {
	case ProtocolTasks:
		return imagetasks.ReferenceWireBytes(ctx, ref, limits)
	case ProtocolXuetian:
		return xuetianai.ReferenceWireBytes(ctx, ref, limits)
	default:
		return 0, fmt.Errorf("不支持的图片接入协议")
	}
}

func ValidateRequestBudget(protocol string, request RequestDTO, referenceBytes []int64) error {
	switch Protocol(protocol) {
	case ProtocolTasks:
		return imagetasks.ValidateRequestBudget(request, referenceBytes)
	case ProtocolXuetian:
		return xuetianai.ValidateRequestBudget(request, referenceBytes)
	default:
		return fmt.Errorf("不支持的图片接入协议")
	}
}

// 每次候选尝试都在费用占用前复核，调用者不会在候选之间共享压缩结果或请求体。
func ValidateReferences(ctx context.Context, protocol string, request RequestDTO) error {
	limits := request.Limits(contract.DefaultImageReferenceCount, Protocol(protocol) == ProtocolTasks)
	sizes := make([]int64, 0, len(request.References))
	for i, ref := range request.References {
		size, err := ReferenceWireBytes(ctx, protocol, ref, limits)
		if err != nil {
			return fmt.Errorf("第 %d 张参考图：%w", i+1, err)
		}
		sizes = append(sizes, size)
	}
	return ValidateRequestBudget(protocol, request, sizes)
}
