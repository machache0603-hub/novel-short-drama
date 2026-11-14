package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/pkg/errs"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
)

type imageProviderEditKey struct{}
type imageProviderEdit struct {
	revision        string
	limitsSpecified bool
}

func imageProviderRevision(p managedImageProvider) string {
	// 启停与价格由各自接口维护，不会被编辑表单覆盖。
	p.Enabled, p.Prices = false, nil
	data, _ := json.Marshal(p)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func imageProviderEditConflict() error {
	return errs.Conflict(60024, "服务商配置已更新，请刷新列表后重新编辑；当前草稿尚未保存")
}

func providerImageLimits(p managedImageProvider, model string) *contract.EffectiveImageReferenceLimits {
	c := imagegen.Capabilities(p.Protocol, model)
	if c == nil || p.ReferenceLimits.Validate(imagegen.Protocol(p.Protocol) == imagegen.ProtocolTasks) != nil {
		return nil
	}
	limits := p.ReferenceLimits.Effective(c.MaxReferences, imagegen.Protocol(p.Protocol) == imagegen.ProtocolTasks)
	return &limits
}

func providerImageCapabilities(p managedImageProvider, model string) *contract.ImageCapabilitiesDTO {
	c := imagegen.Capabilities(p.Protocol, model)
	limits := providerImageLimits(p, model)
	if c == nil || limits == nil {
		return nil
	}
	c.MaxReferences = limits.MaxReferences
	bounds := limits.ImageReferenceBounds
	c.ReferenceLimits = &bounds
	return c
}

func imageTargetReferenceLimits(p routeTarget, model string) contract.EffectiveImageReferenceLimits {
	if p.ImageReferenceLimits != nil {
		return *p.ImageReferenceLimits
	}
	maximum := contract.DefaultImageReferenceCount
	if c := imagegen.Capabilities(p.Protocol, model); c != nil {
		maximum = c.MaxReferences
	}
	return contract.DefaultImageReferenceLimits(maximum, imagegen.Protocol(p.Protocol) == imagegen.ProtocolTasks)
}

func imageRouteReferenceLimits(targets []routeTarget, model string) contract.EffectiveImageReferenceLimits {
	out := imageTargetReferenceLimits(targets[0], model)
	for _, p := range targets[1:] {
		next := imageTargetReferenceLimits(p, model)
		out.MaxReferences = min(out.MaxReferences, next.MaxReferences)
		out.MaxImageBytes = min(out.MaxImageBytes, next.MaxImageBytes)
		out.MaxTotalBytes = min(out.MaxTotalBytes, next.MaxTotalBytes)
	}
	return out
}

// 候选不满足本地素材限制时直接跳过，不记录成上游故障，也不申请费用。
type imageReferenceCandidateError struct{ err error }

func (e *imageReferenceCandidateError) Error() string { return e.err.Error() }
func (e *imageReferenceCandidateError) Unwrap() error { return e.err }

type imageReferenceBudget struct {
	target routeTarget
	sizes  []int64
	err    error
}

func (b *imageReferenceBudget) probe(ctx context.Context, model string, ref imagegen.ReferenceDTO) {
	if b.err != nil {
		return
	}
	size, err := imagegen.ReferenceWireBytes(ctx, b.target.Protocol, ref, imageTargetReferenceLimits(b.target, model))
	if err != nil {
		b.err = fmt.Errorf("第 %d 张参考图：%w", len(b.sizes)+1, err)
	}
	b.sizes = append(b.sizes, size)
}
