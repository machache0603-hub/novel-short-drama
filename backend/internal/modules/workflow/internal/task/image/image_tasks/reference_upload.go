package imagetasks

import (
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

func referenceUploadImages(ctx context.Context, refs []ReferenceDTO) ([]string, error) {
	images := make([]string, 0, len(refs))
	for i, ref := range refs {
		data, mime, err := referenceUploadImage(ctx, ref.Data)
		if err != nil {
			return nil, fmt.Errorf("第 %d 张参考图：%w", i+1, err)
		}
		images = append(images, "data:"+mime+";base64,"+base64.StdEncoding.EncodeToString(data))
	}
	return images, nil
}

func referenceUploadImage(ctx context.Context, data []byte) ([]byte, string, error) {
	if err := ctx.Err(); err != nil {
		return nil, "", err
	}
	mime := http.DetectContentType(data)
	if len(data) == 0 || len(data) >= 50<<20 || (mime != "image/png" && mime != "image/jpeg" && mime != "image/webp" && mime != "image/gif") {
		return nil, "", fmt.Errorf("参考图格式无效或达到 50MB")
	}
	if len(data) <= referenceUploadBytes {
		return data, mime, nil
	}
	// Never silently flatten an animated reference into its first frame.
	if mime == "image/gif" || animatedReference(data, mime) {
		return nil, "", fmt.Errorf("动态图超过 2MB，请先转换为静态参考图")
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
	for side := min(3072, max(cfg.Width, cfg.Height)); ; side = max(512, side*3/4) {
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
				if err != nil || out.Len() <= referenceUploadBytes {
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
		if out.Len() <= referenceUploadBytes {
			return out.Bytes(), mime, nil
		}
		if side <= 512 {
			return nil, "", fmt.Errorf("压缩后仍超过 2MB，请缩小后重试")
		}
	}
}
