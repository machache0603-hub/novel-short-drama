package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"fmt"
	"slices"
	"strings"
)

// Models is the explicit catalog documented for the asynchronous image endpoint.
// Names that are only mentioned as wildcard families must not be submitted.
func Models() []string {
	return []string{
		"gpt-image-2", "b/gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst",
		"gemini-3.1-flash-image-preview", "gemini-3-pro-image-preview",
		"gemini-3.1-flash-image-preview-plus", "gemini-3-pro-image-preview-plus",
		"gemini-3.1-flash-lite-image",
	}
}

func Capabilities(model string) *contract.ImageCapabilitiesDTO {
	if !slices.Contains(Models(), model) {
		return nil
	}
	c := &contract.ImageCapabilitiesDTO{
		Resolutions:  []string{"1K", "2K", "4K"},
		AspectRatios: []string{"1:1", "16:9", "9:16", "3:2", "2:3", "4:3", "3:4", "4:5", "5:4", "21:9"},
		Qualities:    []string{"auto", "low", "medium", "high", "xhigh", "max"}, MaxReferences: 14, DefaultResolution: "1K", DefaultQuality: "auto",
	}
	if directGPTImageModel(model) {
		c.Note = "尺寸按模型限制保持画幅与计费档位；1K 不支持 16:9、9:16、21:9，请选择 2K 或 4K。"
		c.AspectRatiosByResolution = make(map[string][]string)
		for _, resolution := range c.Resolutions {
			c.AspectRatiosByResolution[resolution] = []string{}
			for _, ratio := range c.AspectRatios {
				if _, err := ImageSizeForModel(model, ratio, resolution); err == nil {
					c.AspectRatiosByResolution[resolution] = append(c.AspectRatiosByResolution[resolution], ratio)
				}
			}
		}
	}
	if strings.HasPrefix(model, "gemini-") {
		// This endpoint documents no selectable Gemini quality values. Omit it
		// even for older drafts carrying GPT's quality choice.
		c.Qualities = []string{}
		c.DefaultQuality = ""
		c.Note = "每次生成 1 张，质量由上游模型决定；支持文生图与多图参考。"
	}
	if model == "gemini-3.1-flash-lite-image" {
		c.Resolutions = []string{"1K"}
		c.Note = "固定 1K 输出，建议单图参考或文生图；每次生成 1 张。"
	}
	return c
}

// NormalizeQuality uses shared UI values without forwarding legacy choices or
// the local "auto" sentinel to this protocol. Gemini has no quality control.
func NormalizeQuality(model, quality string) (string, error) {
	switch quality {
	case "", "auto":
		quality = "auto"
	case "standard":
		quality = "medium"
	case "hd":
		quality = "high"
	case "low", "medium", "high", "xhigh", "max":
	default:
		return "", fmt.Errorf("不支持的图片质量，请重新选择")
	}
	if strings.HasPrefix(model, "gemini-") {
		return "", nil
	}
	return quality, nil
}

func ValidateParams(r contract.ImageRequestDTO) error {
	c := Capabilities(r.Model)
	if c == nil {
		return fmt.Errorf("不支持的图片任务模型 %q", r.Model)
	}
	resolution := r.Resolution
	if resolution == "" {
		resolution = c.DefaultResolution
	}
	if !slices.Contains(c.Resolutions, resolution) {
		return fmt.Errorf("模型 %s 仅支持 %s 分辨率，请重新选择", r.Model, strings.Join(c.Resolutions, " / "))
	}
	maximum := r.Limits(c.MaxReferences, true).MaxReferences
	if len(r.References) > maximum {
		return fmt.Errorf("参考图最多 %d 张", maximum)
	}
	if _, err := NormalizeQuality(r.Model, r.Quality); err != nil {
		return err
	}
	_, err := ImageSizeForModel(r.Model, r.AspectRatio, resolution)
	return err
}
