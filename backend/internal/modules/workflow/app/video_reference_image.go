package app

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"path"
	"strings"
	"unicode"
	"unicode/utf16"
)

// 仅供 DB1～DB4 使用，不改变资产 MIME、原文件或 API 视频通道。
func videoReferenceImageConfig(data []byte, number int, name string) (image.Config, string, error) {
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if errors.Is(err, image.ErrFormat) || (format != "png" && format != "jpeg" && format != "webp") {
		return image.Config{}, "", videoReferenceImageError(number, name, "不是有效的 PNG/JPEG/WebP 图片，请另存为 PNG 或 JPG 后重新上传")
	}
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 {
		return image.Config{}, "", videoReferenceImageError(number, name, "：参考图文件无法解码，请检查原素材")
	}
	if int64(cfg.Width)*int64(cfg.Height) > 40_000_000 {
		return image.Config{}, "", videoReferenceImageError(number, name, fmt.Sprintf("为 %d×%d，超过 4000 万像素上限", cfg.Width, cfg.Height))
	}
	return cfg, "image/" + format, nil
}

func videoReferenceImageError(number int, name, message string) error {
	name = cleanVideoReferenceName(name)
	if name == "" {
		name = "未命名图片"
	}
	return fmt.Errorf("第 %d 张参考图「%s」%s", max(1, number), truncateVideoReferenceName(name, 255), message)
}

func cleanVideoReferenceName(name string) string {
	name = path.Base(strings.ReplaceAll(name, `\`, "/"))
	name = strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return '_'
		}
		return r
	}, name))
	if name == "." || name == ".." || name == "/" {
		return ""
	}
	return name
}

func truncateVideoReferenceName(name string, limit int) string {
	units := 0
	var safe strings.Builder
	for _, r := range name {
		size := len(utf16.Encode([]rune{r}))
		if units+size > limit {
			break
		}
		safe.WriteRune(r)
		units += size
	}
	return safe.String()
}

// 原名称只进入任务快照；JPEG 的既有 .jpg/.jpeg 均有效，纠错时采用 .jpg。
// 先为扩展名预留 UTF-16 长度，防止截断后再次规范化产生另一名称。
func videoReferenceFilename(name, mime string) string {
	want := map[string]string{"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}[mime]
	name = cleanVideoReferenceName(name)
	if name == "" {
		if want != "" {
			name = "reference" + want
		} else {
			name = "reference." + strings.TrimPrefix(strings.TrimPrefix(mime, "image/"), "video/")
		}
	}
	ext := path.Ext(name)
	if want == "" {
		return truncateVideoReferenceName(name, 255)
	}
	base := strings.TrimSuffix(name, ext)
	if strings.ToLower(ext) != want && !(mime == "image/jpeg" && strings.EqualFold(ext, ".jpeg")) {
		ext = want
	}
	if base == "" {
		base = "reference"
	}
	return truncateVideoReferenceName(base, 255-len(ext)) + ext
}
