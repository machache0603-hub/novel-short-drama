package image

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/image/image_tasks"
	"context"
)

// ResumeTask only resumes the original asynchronous image request. It never
// resolves the current model route or creates a fresh idempotency key.
func ResumeTask(ctx context.Context, source contract.ImageTaskSubmission) (MediaDTO, error) {
	return imagetasks.Resume(ctx, source)
}

// Generator 为将来的真实生图驱动预留同步契约。当前没有注册驱动或模拟实现。
// 驱动只负责生成字节；鉴权读取参考图、资产入库、历史持久化由调用方负责。
type Generator = contract.ImageGenerator
type ReferenceDTO = contract.ImageReferenceDTO
type RequestDTO = contract.ImageRequestDTO
type MediaDTO = contract.ImageMediaDTO

// Keep the old helper at the image module boundary for callers and tests.
func ValidateReferenceSizes(refs []ReferenceDTO) error {
	return contract.ValidateImageReferenceSizes(refs)
}

// ImageSize remains at the image module boundary for the workflow parameter
// validator; the wire implementation lives in the image_tasks driver.
func ImageSize(ratio, resolution string) (string, error) {
	return imagetasks.ImageSize(ratio, resolution)
}
