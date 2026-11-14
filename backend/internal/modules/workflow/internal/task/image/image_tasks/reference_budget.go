package imagetasks

import (
	"encoding/json"
	"fmt"
)

func imageRequestBody(r RequestDTO, images []string) (map[string]any, error) {
	size, err := ImageSizeForModel(r.Model, r.AspectRatio, r.Resolution)
	if err != nil {
		return nil, err
	}
	body := map[string]any{"model": r.Model, "prompt": r.Prompt, "size": size, "n": 1, "response_format": "url"}
	quality, err := NormalizeQuality(r.Model, r.Quality)
	if err != nil {
		return nil, err
	}
	if quality != "" && quality != "auto" {
		body["quality"] = quality
	}
	if len(images) > 0 {
		body["image"] = images
	}
	return body, nil
}

// data URI 仅含不需要 JSON 转义的字符，空字符串占位后的长度加编码长度等于实际请求体。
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
	return r.Limits(Capabilities(r.Model).MaxReferences, true).ValidateRequestBytes(size)
}
