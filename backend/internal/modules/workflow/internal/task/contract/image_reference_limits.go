package contract

import (
	"fmt"
	"strconv"
)

const (
	ImageReferenceMiB          = int64(1 << 20)
	DefaultImageReferenceCount = 14
)

// 空字段沿用协议／型号默认值；零和负数不代表默认。
type ImageReferenceLimits struct {
	MaxReferences             *int   `json:"maxReferences,omitempty"`
	MaxImageBytes             *int64 `json:"maxImageBytes,omitempty"`
	MaxTotalBytes             *int64 `json:"maxTotalBytes,omitempty"`
	MaxRequestBytes           *int64 `json:"maxRequestBytes,omitempty"`
	AutoCompress              *bool  `json:"autoCompress,omitempty"`
	CompressionThresholdBytes *int64 `json:"compressionThresholdBytes,omitempty"`
	CompressionMaxEdge        *int   `json:"compressionMaxEdge,omitempty"`
}

type ImageReferenceBounds struct {
	MaxReferences int   `json:"maxReferences"`
	MaxImageBytes int64 `json:"maxImageBytes"`
	MaxTotalBytes int64 `json:"maxTotalBytes"`
}

// 只读执行快照，不存入已持久化提交，也不参与旧提交恢复。
type EffectiveImageReferenceLimits struct {
	ImageReferenceBounds
	MaxRequestBytes           int64 `json:"maxRequestBytes"`
	AutoCompress              bool  `json:"autoCompress"`
	CompressionThresholdBytes int64 `json:"compressionThresholdBytes"`
	CompressionMaxEdge        int   `json:"compressionMaxEdge"`
}

func DefaultImageReferenceLimits(modelMaximum int, asynchronous bool) EffectiveImageReferenceLimits {
	out := EffectiveImageReferenceLimits{ImageReferenceBounds: ImageReferenceBounds{MaxReferences: modelMaximum, MaxImageBytes: 50 << 20, MaxTotalBytes: 80 << 20}, AutoCompress: asynchronous, CompressionThresholdBytes: 2 << 20, CompressionMaxEdge: 3072}
	if asynchronous {
		out.MaxRequestBytes = 48 << 20
	}
	return out
}

func (c *ImageReferenceLimits) Effective(modelMaximum int, asynchronous bool) EffectiveImageReferenceLimits {
	out := DefaultImageReferenceLimits(modelMaximum, asynchronous)
	if c == nil {
		return out
	}
	if c.MaxReferences != nil {
		out.MaxReferences = *c.MaxReferences
	}
	if c.MaxImageBytes != nil {
		out.MaxImageBytes = *c.MaxImageBytes
	}
	if c.MaxTotalBytes != nil {
		out.MaxTotalBytes = *c.MaxTotalBytes
	}
	if c.MaxRequestBytes != nil {
		out.MaxRequestBytes = *c.MaxRequestBytes
	}
	if c.AutoCompress != nil {
		out.AutoCompress = *c.AutoCompress
	}
	if c.CompressionThresholdBytes != nil {
		out.CompressionThresholdBytes = *c.CompressionThresholdBytes
	}
	if c.CompressionMaxEdge != nil {
		out.CompressionMaxEdge = *c.CompressionMaxEdge
	}
	return out
}

func (c *ImageReferenceLimits) Validate(asynchronous bool) error {
	if c == nil {
		return nil
	}
	if c.MaxReferences != nil && (*c.MaxReferences < 1 || *c.MaxReferences > 32) {
		return fmt.Errorf("参考图最多张数须为 1～32 的整数")
	}
	if c.MaxImageBytes != nil && (*c.MaxImageBytes < 1<<20 || *c.MaxImageBytes > 100<<20) {
		return fmt.Errorf("单张原图上限须为 1～100MB 的整数字节数")
	}
	if c.MaxTotalBytes != nil && (*c.MaxTotalBytes < 1<<20 || *c.MaxTotalBytes > 300<<20) {
		return fmt.Errorf("原图合计上限须为 1～300MB 的整数字节数")
	}
	if c.MaxRequestBytes != nil && (*c.MaxRequestBytes < 1<<20 || *c.MaxRequestBytes > 512<<20) {
		return fmt.Errorf("最终请求体上限须为 1～512MB 的整数字节数")
	}
	effective := c.Effective(DefaultImageReferenceCount, asynchronous)
	if effective.MaxTotalBytes < effective.MaxImageBytes {
		return fmt.Errorf("原图合计上限不得小于单张原图上限")
	}
	if !asynchronous {
		if c.AutoCompress != nil || c.CompressionThresholdBytes != nil || c.CompressionMaxEdge != nil {
			return fmt.Errorf("同步图片协议不支持自动压缩设置")
		}
		return nil
	}
	if effective.CompressionThresholdBytes < 256<<10 || effective.CompressionThresholdBytes > effective.MaxImageBytes {
		return fmt.Errorf("压缩触发阈值须为至少 256KB 的整数字节数，且不得超过单张原图上限")
	}
	if effective.CompressionMaxEdge < 512 || effective.CompressionMaxEdge > 8192 {
		return fmt.Errorf("压缩长边须为 512～8192 的整数像素")
	}
	return nil
}

func (c *ImageReferenceLimits) IsDefault() bool {
	return c == nil || c.MaxReferences == nil && c.MaxImageBytes == nil && c.MaxTotalBytes == nil && c.MaxRequestBytes == nil && c.AutoCompress == nil && c.CompressionThresholdBytes == nil && c.CompressionMaxEdge == nil
}

func copyImageLimit[T any](value *T) *T {
	if value == nil {
		return nil
	}
	copy := *value
	return &copy
}
func (c *ImageReferenceLimits) Clone() *ImageReferenceLimits {
	if c == nil {
		return nil
	}
	return &ImageReferenceLimits{MaxReferences: copyImageLimit(c.MaxReferences), MaxImageBytes: copyImageLimit(c.MaxImageBytes), MaxTotalBytes: copyImageLimit(c.MaxTotalBytes), MaxRequestBytes: copyImageLimit(c.MaxRequestBytes), AutoCompress: copyImageLimit(c.AutoCompress), CompressionThresholdBytes: copyImageLimit(c.CompressionThresholdBytes), CompressionMaxEdge: copyImageLimit(c.CompressionMaxEdge)}
}

func ImageReferenceBytesLabel(bytes int64) string {
	return strconv.FormatFloat(float64(bytes)/float64(ImageReferenceMiB), 'f', -1, 64) + "MB"
}

func (b ImageReferenceBounds) Validate(count int, single, total int64) error {
	if count > b.MaxReferences {
		return fmt.Errorf("参考图最多 %d 张", b.MaxReferences)
	}
	if single >= b.MaxImageBytes {
		return fmt.Errorf("单张参考图须小于 %s", ImageReferenceBytesLabel(b.MaxImageBytes))
	}
	if total >= b.MaxTotalBytes {
		return fmt.Errorf("参考图合计须小于 %s", ImageReferenceBytesLabel(b.MaxTotalBytes))
	}
	return nil
}

func (l EffectiveImageReferenceLimits) ValidateRequestBytes(size int64) error {
	if l.MaxRequestBytes > 0 && size > l.MaxRequestBytes {
		return fmt.Errorf("图片请求超过 %s，请减少参考图或缩短提示词后重试", ImageReferenceBytesLabel(l.MaxRequestBytes))
	}
	return nil
}
