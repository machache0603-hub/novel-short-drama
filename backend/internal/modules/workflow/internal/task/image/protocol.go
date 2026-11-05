package image

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/image/image_tasks"
	xuetianai "backend/internal/modules/workflow/internal/task/image/xuetianai_com"
	"context"
	"fmt"
	"regexp"
	"strings"
)

func Download(ctx context.Context, source contract.ImageDeliverySource) (MediaDTO, error) {
	switch Protocol(source.Protocol) {
	case ProtocolTasks:
		return imagetasks.Download(ctx, source)
	case ProtocolXuetian:
		return xuetianai.Download(ctx, source)
	default:
		return MediaDTO{}, fmt.Errorf("不支持的图片下载协议")
	}
}

const ProtocolTasks = "image-tasks"
const ProtocolXuetian = "xuetianai"

func Protocol(value string) string {
	if value == "" {
		return ProtocolTasks
	}
	return value
}
func Models(protocol string) []string {
	switch Protocol(protocol) {
	case ProtocolTasks:
		return imagetasks.Models()
	case ProtocolXuetian:
		return []string{"gpt-image-2"}
	default:
		return nil
	}
}

func Capabilities(protocol, model string) *contract.ImageCapabilitiesDTO {
	switch Protocol(protocol) {
	case ProtocolTasks:
		return imagetasks.Capabilities(model)
	case ProtocolXuetian:
		return xuetianai.Capabilities(model)
	}
	return nil
}

// ValidateParams runs before queue admission and again for the actual route.
func ValidateParams(protocol string, r RequestDTO) error {
	switch Protocol(protocol) {
	case ProtocolTasks:
		return imagetasks.ValidateParams(r)
	case ProtocolXuetian:
		return xuetianai.ValidateParams(r)
	default:
		return fmt.Errorf("不支持的图片接入协议")
	}
}

// NormalizeParams applies protocol-specific legacy compatibility before a new
// request snapshot is saved. Existing historical snapshots are not rewritten.
func NormalizeParams(protocol string, r RequestDTO) (RequestDTO, error) {
	if err := ValidateParams(protocol, r); err != nil {
		return r, err
	}
	var err error
	switch Protocol(protocol) {
	case ProtocolTasks:
		r.Quality, err = imagetasks.NormalizeQuality(r.Model, r.Quality)
	case ProtocolXuetian:
		r.Quality, err = xuetianai.NormalizeQuality(r.Quality)
	}
	return r, err
}

// Prices stay decimal strings; the wallet converts them into integer micro-yuan.
func ValidatePrice(value string) error {
	if !regexp.MustCompile(`^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$`).MatchString(value) || strings.Trim(value, "0.") == "" {
		return fmt.Errorf("每张计费金额须大于 0，最多 6 位小数")
	}
	return nil
}
func NewGenerator(protocol, base, key, price string) (Generator, error) {
	switch Protocol(protocol) {
	case ProtocolTasks:
		return imagetasks.New(base, key)
	case ProtocolXuetian:
		return xuetianai.New(base, key, price)
	default:
		return nil, fmt.Errorf("不支持的图片接入协议")
	}
}
