package imagetasks

import (
	"regexp"
	"strings"
	"unicode"
)

type taskError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

var errorLink = regexp.MustCompile(`(?i)https?://[^\s<>"']+`)
var errorSecret = regexp.MustCompile(`(?i)(?:bearer\s+|sk-)[a-z0-9_./+=-]+`)

func (g *Generator) failureDetail(detail taskError, fallback string) string {
	message := strings.TrimSpace(detail.Message)
	if message == "" {
		message = fallback
	}
	if code := strings.TrimSpace(detail.Code); code != "" {
		message = code + ": " + message
	}
	if g.key != "" {
		message = strings.ReplaceAll(message, g.key, "[已隐藏]")
	}
	message = errorLink.ReplaceAllString(message, "[链接已隐藏]")
	message = errorSecret.ReplaceAllString(message, "[凭据已隐藏]")
	message = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, message)
	runes := []rune(message)
	if len(runes) > 500 {
		message = string(runes[:500]) + "…"
	}
	return message
}
