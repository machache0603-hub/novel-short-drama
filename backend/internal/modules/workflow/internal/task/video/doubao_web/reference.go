// Package doubaoweb 只负责将任务参考图发送到已获授权的单文件上传地址。
package doubaoweb

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"backend/internal/pkg/netguard"
)

var ErrUpload = errors.New("服务器上传参考图失败，请核对本次上传状态")

type Ticket struct {
	URL           string
	Authorization string
}

type Uploader struct{ client *http.Client }

func NewUploader() *Uploader {
	client := netguard.NewPublicHTTPClient(2 * time.Minute)
	transport := client.Transport.(*http.Transport).Clone()
	transport.MaxConnsPerHost = 12
	transport.MaxIdleConnsPerHost = 12
	transport.MaxIdleConns = 12
	client.Transport = transport
	return &Uploader{client: client}
}

// 固定主机来自官方 ImageX SDK；专用线路只允许已核验的服务域名、地域和运营商标识。
// https://docs.volcengine.com/docs/veimagex/mini-programs-version-upload-sdk-access-documentation-old-version?lang=zh
var uploadRouteHost = regexp.MustCompile(`^tos-(?:d-(?:x|cm|ct|cu)-(?:lf|hl|lq)|(?:lf|hl|lq)-x)\.(?:snssdk\.com|bytedancevod\.com)$`)

func allowedUploadHost(host string) bool {
	switch host {
	case "tos-nc2-slb1.bytecdn.cn", "tos-nc2-slb2.bytecdn.cn", "tos-lf-x-tob.bytecdn.cn", "tos-lq-x-tob.bytecdn.cn", "tos-hl-x-tob.bytecdn.cn":
		return true
	default:
		return uploadRouteHost.MatchString(host)
	}
}

// 不提供任意网址或请求头代理。仅允许已核验的图片上传主机和单文件路径。
func Validate(t Ticket) error {
	u, err := netguard.PublicHTTPSURL(t.URL)
	if err != nil || !allowedUploadHost(u.Host) || u.RawQuery != "" || u.RawPath != "" || !strings.HasPrefix(u.Path, "/upload/v1/") || len(u.Path) > 512 {
		return ErrUpload
	}
	key := strings.TrimPrefix(u.Path, "/upload/v1/")
	if len(key) < 8 || !strings.Contains(key, "/") {
		return ErrUpload
	}
	for _, part := range strings.Split(key, "/") {
		if part == "" || part == "." || part == ".." {
			return ErrUpload
		}
		for _, ch := range part {
			if !(ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z' || ch >= '0' && ch <= '9' || ch == '-' || ch == '_' || ch == '.') {
				return ErrUpload
			}
		}
	}
	if len(t.Authorization) < 16 || len(t.Authorization) > 4096 {
		return ErrUpload
	}
	for _, ch := range t.Authorization {
		if ch < 32 || ch > 126 {
			return ErrUpload
		}
	}
	return nil
}

func (u *Uploader) Upload(ctx context.Context, ticket Ticket, mime string, data []byte) error {
	if Validate(ticket) != nil || len(data) == 0 || len(data) > 30<<20 || (mime != "image/png" && mime != "image/jpeg" && mime != "image/webp") {
		return ErrUpload
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, ticket.URL, bytes.NewReader(data))
	if err != nil {
		return ErrUpload
	}
	req.Header.Set("Authorization", ticket.Authorization)
	req.Header.Set("Content-Type", mime)
	req.Header.Set("Content-CRC32", fmt.Sprintf("%08x", crc32.ChecksumIEEE(data)))
	resp, err := u.client.Do(req)
	if err != nil {
		return ErrUpload
	}
	defer resp.Body.Close()
	var reply struct {
		Code json.Number `json:"code"`
	}
	// 有界读到 EOF 才复用连接，不把下一次上传变成新的 TLS 握手。
	body, readErr := io.ReadAll(io.LimitReader(resp.Body, (64<<10)+1))
	if resp.StatusCode != http.StatusOK || readErr != nil || len(body) > 64<<10 || json.Unmarshal(body, &reply) != nil || reply.Code.String() != "2000" {
		return ErrUpload
	}
	return nil
}
