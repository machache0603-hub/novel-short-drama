package image

import (
	"backend/internal/modules/workflow/internal/task/image/image_tasks"
	xuetianai "backend/internal/modules/workflow/internal/task/image/xuetianai_com"
	"fmt"
	"regexp"
	"strings"
)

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
		return []string{"gpt-image-2", "b/gpt-image-2"}
	case ProtocolXuetian:
		return []string{"gpt-image-2"}
	default:
		return nil
	}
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
