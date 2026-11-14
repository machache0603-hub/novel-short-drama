package publicerr

import (
	_ "embed"
	"encoding/json"
	"regexp"
	"strings"
)

// The same closed catalog is bundled by the frontend. Neither side renders
// upstream text, URLs or HTML. Codes describe presentation, never retry policy.
//
//go:embed image_notices.json
var imageCatalogJSON []byte

type ImageNotice struct {
	Label   string `json:"label"`
	Message string `json:"message"`
	Tone    string `json:"tone,omitempty"`
	Doc     string `json:"doc,omitempty"`
}

type imageRule struct {
	Code, Pattern, RequiresPattern string
	compiled, required             *regexp.Regexp
}

var imageCatalog = func() struct {
	ReferenceLimitPatterns []string               `json:"referenceLimitPatterns"`
	Notices                map[string]ImageNotice `json:"notices"`
	APICodes               map[int]string         `json:"apiCodes"`
	Rules                  []imageRule            `json:"rules"`
} {
	var catalog struct {
		ReferenceLimitPatterns []string               `json:"referenceLimitPatterns"`
		Notices                map[string]ImageNotice `json:"notices"`
		APICodes               map[int]string         `json:"apiCodes"`
		Rules                  []imageRule            `json:"rules"`
	}
	if err := json.Unmarshal(imageCatalogJSON, &catalog); err != nil {
		panic(err)
	}
	for i := range catalog.Rules {
		catalog.Rules[i].compiled = regexp.MustCompile(catalog.Rules[i].Pattern)
		if catalog.Rules[i].RequiresPattern != "" {
			catalog.Rules[i].required = regexp.MustCompile(catalog.Rules[i].RequiresPattern)
		}
	}
	return catalog
}()

var imageReferenceLimitPatterns = func() []*regexp.Regexp {
	patterns := make([]*regexp.Regexp, 0, len(imageCatalog.ReferenceLimitPatterns))
	for _, pattern := range imageCatalog.ReferenceLimitPatterns {
		patterns = append(patterns, regexp.MustCompile(pattern))
	}
	return patterns
}()

// 只允许固定模板与数值；任意上游文本仍映射为封闭文案。
func ImagePublicMessage(raw, code string) string {
	text := strings.TrimPrefix(raw, "图片生成配置不合法：")
	if parts := strings.Split(text, ": "); len(parts) == 2 && parts[0] == parts[1] {
		text = parts[0]
	}
	for _, pattern := range imageReferenceLimitPatterns {
		if pattern.MatchString(text) {
			return text
		}
	}
	return ImageMessage(code)
}

func ImageMessage(code string) string {
	if notice, ok := imageCatalog.Notices[code]; ok {
		return notice.Message
	}
	return imageCatalog.Notices["unknown"].Message
}

// A business code is used only when produced by this application. HTTP 401/
// 429 from a provider must not become a local login/wallet failure.
func ImageCode(raw string, businessCode int) string {
	if code := imageCatalog.APICodes[businessCode]; code != "" {
		return code
	}
	if raw == "" {
		return ""
	}
	for code, notice := range imageCatalog.Notices {
		if strings.Contains(raw, notice.Message) {
			return code
		}
	}
	text := strings.ToLower(raw)
	for _, rule := range imageCatalog.Rules {
		// The image-tasks adapter emits the required prefix only for an explicit
		// upstream failed status. A local failure or empty success is insufficient.
		if rule.compiled.MatchString(text) && (rule.required == nil || rule.required.MatchString(text)) {
			return rule.Code
		}
	}
	return "unknown"
}

// The durable pipeline knows whether submission was accepted or an image was
// produced; diagnostic wording alone cannot establish these facts.
func ImagePendingCode(raw, phase string, accepted bool) string {
	code := ImageCode(raw, 0)
	if phase == "saving" || phase == "publishing" {
		return "save_failed"
	}
	if phase == "downloading" {
		switch code {
		case "result_expired", "result_invalid", "result_unknown", "result_missing", "save_failed":
			return code
		}
		return "download_failed"
	}
	switch code {
	case "result_expired", "result_unknown", "result_missing", "save_failed":
		return code
	}
	if accepted {
		return "progress_unavailable"
	}
	return "submission_unknown"
}

// ImageAPIError reads only documented error fields; a stage is never inferred
// from prose or from the fact that reference images were supplied.
func ImageAPIError(data []byte) string {
	var body struct {
		Error struct {
			Code              string `json:"code"`
			Type              string `json:"type"`
			Message           string `json:"message"`
			ModerationDetails struct {
				Stage string `json:"moderation_stage"`
			} `json:"moderation_details"`
		} `json:"error"`
	}
	if json.Unmarshal(data, &body) != nil {
		return "unknown"
	}
	err := body.Error
	code := ImageCode(err.Code+" "+err.Type+" "+err.Message, 0)
	if code == "content" {
		switch err.ModerationDetails.Stage {
		case "input":
			return "content_input"
		case "output":
			return "content_output"
		}
	}
	return code
}
