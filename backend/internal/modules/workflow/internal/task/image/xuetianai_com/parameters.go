package xuetianai

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"fmt"
)

// Capabilities is deliberately independent of the asynchronous image protocol.
// Canonical UI quality values map to this provider's established wire values.
func Capabilities(model string) *contract.ImageCapabilitiesDTO {
	if model != "gpt-image-2" {
		return nil
	}
	return &contract.ImageCapabilitiesDTO{
		Resolutions:   []string{"1K", "2K", "4K"},
		AspectRatios:  []string{"1:1", "16:9", "9:16", "3:2", "2:3", "4:3", "3:4"},
		Qualities:     []string{"auto", "medium", "high"},
		MaxReferences: 14, DefaultResolution: "1K", DefaultQuality: "auto",
	}
}

func NormalizeQuality(quality string) (string, error) {
	switch quality {
	case "", "auto":
		return "auto", nil
	case "standard", "medium":
		return "medium", nil
	case "hd", "high":
		return "high", nil
	default:
		return "", fmt.Errorf("此图片服务商不支持该质量，请重新选择")
	}
}

func ValidateParams(r contract.ImageRequestDTO) error {
	if r.Model != "gpt-image-2" {
		return fmt.Errorf("xuetianai 请选择 gpt-image-2")
	}
	maximum := r.Limits(Capabilities(r.Model).MaxReferences, false).MaxReferences
	if len(r.References) > maximum {
		return fmt.Errorf("参考图最多 %d 张", maximum)
	}
	if _, err := NormalizeQuality(r.Quality); err != nil {
		return err
	}
	_, err := XuetianSize(r.AspectRatio, r.Resolution)
	return err
}
