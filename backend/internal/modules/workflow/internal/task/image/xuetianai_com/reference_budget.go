package xuetianai

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
)

func ReferenceWireBytes(ctx context.Context, ref ReferenceDTO, limits contract.EffectiveImageReferenceLimits) (int64, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	mime := http.DetectContentType(ref.Data)
	if len(ref.Data) == 0 || (mime != "image/png" && mime != "image/jpeg" && mime != "image/webp") {
		return 0, fmt.Errorf("参考图须为有效的 PNG、JPEG 或 WebP 图片")
	}
	if err := limits.ImageReferenceBounds.Validate(1, int64(len(ref.Data)), 0); err != nil {
		return 0, err
	}
	return int64(len("data:"+mime+";base64,")) + int64(base64.StdEncoding.EncodedLen(len(ref.Data))), nil
}

func imageRequestBody(r RequestDTO, images []string) (map[string]any, error) {
	size, err := XuetianSize(r.AspectRatio, r.Resolution)
	if err != nil {
		return nil, err
	}
	body := map[string]any{"model": r.Model, "prompt": r.Prompt, "n": 1, "size": size, "response_format": "url"}
	quality, err := NormalizeQuality(r.Quality)
	if err != nil {
		return nil, err
	}
	if quality == "medium" {
		body["quality"] = "standard"
	} else if quality == "high" {
		body["quality"] = "hd"
	}
	if len(images) > 0 {
		body["image"] = images
	}
	return body, nil
}

func ValidateRequestBudget(r RequestDTO, referenceBytes []int64) error {
	if err := ValidateParams(r); err != nil {
		return err
	}
	if len(referenceBytes) != len(r.References) {
		return fmt.Errorf("参考图体积核对不完整")
	}
	body, err := imageRequestBody(r, make([]string, len(referenceBytes)))
	if err != nil {
		return err
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	size := int64(len(raw))
	for _, n := range referenceBytes {
		if n < 0 {
			return fmt.Errorf("参考图体积无效")
		}
		size += n
	}
	return r.Limits(14, false).ValidateRequestBytes(size)
}
