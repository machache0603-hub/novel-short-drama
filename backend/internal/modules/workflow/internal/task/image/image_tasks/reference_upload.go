package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const referenceUploadBytes = 2 << 20
const imageSubmissionMaxBytes = 48 << 20

// Decoding large references is serialized to bound transient pixel memory.
// Original assets, their ordering and history are never rewritten.
var referenceUploadSlot = make(chan struct{}, 1)

func referenceUploadImages(ctx context.Context, refs []ReferenceDTO, limits ...contract.EffectiveImageReferenceLimits) ([]string, error) {
	images := make([]string, 0, len(refs))
	for i, ref := range refs {
		data, mime, err := referenceUploadImage(ctx, ref.Data, limits...)
		if err != nil {
			return nil, fmt.Errorf("第 %d 张参考图：%w", i+1, err)
		}
		images = append(images, "data:"+mime+";base64,"+base64.StdEncoding.EncodeToString(data))
	}
	return images, nil
}

func referenceUploadImage(ctx context.Context, data []byte, options ...contract.EffectiveImageReferenceLimits) ([]byte, string, error) {
	limits := contract.DefaultImageReferenceLimits(contract.DefaultImageReferenceCount, true)
	if len(options) > 0 {
		limits = options[0]
	}
	if err := ctx.Err(); err != nil {
		return nil, "", err
	}
	mime := http.DetectContentType(data)
	if len(data) == 0 || (mime != "image/png" && mime != "image/jpeg" && mime != "image/webp" && mime != "image/gif") {
		return nil, "", fmt.Errorf("参考图须为有效的 PNG、JPEG、WebP 或 GIF 图片")
	}
	if err := limits.ImageReferenceBounds.Validate(1, int64(len(data)), 0); err != nil {
		return nil, "", err
	}
	if !limits.AutoCompress || int64(len(data)) <= limits.CompressionThresholdBytes {
		return data, mime, nil
	}
	// Never silently flatten an animated reference into its first frame.
	if mime == "image/gif" || animatedReference(data, mime) {
		return nil, "", fmt.Errorf("动态图超过 %s，请先转换为静态参考图", contract.ImageReferenceBytesLabel(limits.CompressionThresholdBytes))
	}
	select {
	case referenceUploadSlot <- struct{}{}:
		defer func() { <-referenceUploadSlot }()
	case <-ctx.Done():
		return nil, "", ctx.Err()
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 32768 || cfg.Height > 32768 || int64(cfg.Width)*int64(cfg.Height) > 40_000_000 {
		return nil, "", fmt.Errorf("图片无法解码或超过 4000 万像素，请缩小后重试")
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, "", fmt.Errorf("图片解码失败，请重新导出后重试")
	}
	orientation := referenceOrientation(data, mime)
	for side := min(limits.CompressionMaxEdge, max(cfg.Width, cfg.Height)); ; side = max(512, side*3/4) {
		if err := ctx.Err(); err != nil {
			return nil, "", err
		}
		w, h := cfg.Width, cfg.Height
		if max(w, h) > side {
			w = max(1, cfg.Width*side/max(cfg.Width, cfg.Height))
			h = max(1, cfg.Height*side/max(cfg.Width, cfg.Height))
		}
		dst := image.NewRGBA(image.Rect(0, 0, w, h))
		draw.CatmullRom.Scale(dst, dst.Bounds(), src, src.Bounds(), draw.Src, nil)
		dst = orientReference(dst, orientation)
		var out bytes.Buffer
		mime = "image/png"
		if dst.Opaque() {
			mime = "image/jpeg"
			for _, quality := range []int{92, 85} {
				out.Reset()
				err = jpeg.Encode(&out, dst, &jpeg.Options{Quality: quality})
				if err != nil || int64(out.Len()) <= limits.CompressionThresholdBytes {
					break
				}
			}
		} else {
			err = png.Encode(&out, dst)
		}
		if err != nil {
			return nil, "", fmt.Errorf("图片压缩失败，请重新导出后重试")
		}
		if err := ctx.Err(); err != nil {
			return nil, "", err
		}
		if int64(out.Len()) <= limits.CompressionThresholdBytes {
			return out.Bytes(), mime, nil
		}
		if side <= 512 {
			return nil, "", fmt.Errorf("压缩后仍超过 %s，请缩小后重试", contract.ImageReferenceBytesLabel(limits.CompressionThresholdBytes))
		}
	}
}

// 受理前只保留编码长度，原图和压缩缓冲随本次调用释放，不占用排队任务内存。
// 与真正提交共用转换函数；提交一旦持久化，恢复仅使用原 Body。
func ReferenceWireBytes(ctx context.Context, ref ReferenceDTO, limits contract.EffectiveImageReferenceLimits) (int64, error) {
	data, mime, err := referenceUploadImage(ctx, ref.Data, limits)
	if err != nil {
		return 0, err
	}
	return int64(len("data:"+mime+";base64,")) + int64(base64.StdEncoding.EncodedLen(len(data))), nil
}
