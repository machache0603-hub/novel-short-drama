package imagetasks

import "fmt"

// Direct GPT image tasks forward pixel sizes to the OpenAI image backend. The
// b/ and Gemini adapters translate the requested long-edge tier themselves and
// must retain their own size contract rather than inherit GPT's pixel limits.
func directGPTImageModel(model string) bool {
	switch model {
	case "gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst":
		return true
	}
	return false
}

// ImageSizeForModel preserves both the requested aspect ratio and the selected
// billing tier. In particular, never silently enlarge a 1K request into 2K to
// satisfy GPT's minimum pixel area: the provider bills by the longest edge.
// Existing accepted submissions resume their original serialized body unchanged.
func ImageSizeForModel(model, ratio, resolution string) (string, error) {
	if !directGPTImageModel(model) {
		return ImageSize(ratio, resolution)
	}
	if ratio == "" {
		ratio = "1:1"
	}
	if resolution == "" {
		resolution = "1K"
	}
	if _, err := ImageSize(ratio, resolution); err != nil {
		return "", err
	}
	var widthRatio, heightRatio int
	_, _ = fmt.Sscanf(ratio, "%d:%d", &widthRatio, &heightRatio)
	a, b := widthRatio, heightRatio
	for b != 0 {
		a, b = b, a%b
	}
	widthStep, heightStep := widthRatio/a*16, heightRatio/a*16
	limits := map[string][2]int{"1K": {0, 1024}, "2K": {1024, 2048}, "4K": {2048, 3840}}
	tier := limits[resolution]
	for scale := tier[1] / max(widthStep, heightStep); scale > 0; scale-- {
		width, height := widthStep*scale, heightStep*scale
		longest, pixels := max(width, height), width*height
		if longest <= tier[0] || pixels < 655360 {
			break
		}
		if pixels <= 8294400 {
			return fmt.Sprintf("%dx%d", width, height), nil
		}
	}
	return "", fmt.Errorf("模型 %s 的 %s / %s 无法满足最少 655360 像素且保持该计费档位，请选择 2K 或 4K", model, resolution, ratio)
}
