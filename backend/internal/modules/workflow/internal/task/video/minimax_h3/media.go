package minimaxh3

import (
	"fmt"
	"net/http"
	"slices"
)

// 不相信附件后缀或客户端 MIME，拒绝空文件、超大文件及伪装图片。
func referenceMIME(data []byte) (string, error) {
	if len(data) == 0 || len(data) > maxReferenceBytes {
		return "", fmt.Errorf("图片不能为空，且单张不能超过 5MB")
	}
	mime := http.DetectContentType(data)
	if !slices.Contains([]string{"image/jpeg", "image/png", "image/webp"}, mime) {
		return "", fmt.Errorf("仅支持 JPG、PNG、WebP 图片")
	}
	return mime, nil
}
