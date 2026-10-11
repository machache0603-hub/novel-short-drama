package contract

import (
	"mime"
	"path"
	"strings"
	"unicode"
	"unicode/utf8"
)

// GeneratedAssetName keeps the task title as the filename stem. Provider filenames
// only supply a fallback extension; they must never replace the user's title.
func GeneratedAssetName(title, mediaType, providerName string) string {
	kind, _, err := mime.ParseMediaType(mediaType)
	if err != nil {
		kind = ""
	}
	ext := generatedMediaExtensions[kind]
	if ext == "" {
		candidate := strings.ToLower(path.Ext(providerName))
		if isGeneratedMediaExtension(candidate) {
			ext = candidate
		} else {
			ext = ".bin"
		}
	}
	name := strings.TrimSpace(title)
	if oldExt := path.Ext(name); isGeneratedMediaExtension(strings.ToLower(oldExt)) {
		name = strings.TrimSuffix(name, oldExt)
	}
	name = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune(`/\:*?"<>|`, r) {
			return '_'
		}
		return r
	}, name)
	name = strings.Trim(name, ". ")
	// Leave room for an extension and the asset library's collision suffix.
	for len(name) > 200 {
		_, size := utf8.DecodeLastRuneInString(name)
		name = name[:len(name)-size]
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = "未命名产物"
	}
	return name + ext
}

func isGeneratedMediaExtension(ext string) bool {
	if ext == ".jpeg" {
		return true
	}
	for _, known := range generatedMediaExtensions {
		if ext == known {
			return true
		}
	}
	return false
}

var generatedMediaExtensions = map[string]string{
	"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
	"image/gif": ".gif", "image/avif": ".avif", "image/svg+xml": ".svg", "image/bmp": ".bmp",
	"video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov",
	"video/x-matroska": ".mkv", "video/x-msvideo": ".avi", "video/x-m4v": ".m4v",
	"audio/mpeg": ".mp3", "audio/mp3": ".mp3", "audio/wav": ".wav", "audio/x-wav": ".wav",
	"audio/ogg": ".ogg", "audio/mp4": ".m4a", "audio/x-m4a": ".m4a",
	"audio/flac": ".flac", "audio/x-flac": ".flac", "audio/aac": ".aac",
}
