package imagetasks

import (
	"backend/internal/pkg/netguard"
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

var imageResultFile = regexp.MustCompile(`^[0-9]+\.(png|jpg|jpeg|webp|gif)$`)

// Both upstream download endpoints require the original provider credential.
// Accept only this task's files on the exact configured origin. Preserve the
// signed query verbatim; never follow a response URL to another credential host.
func imageResultURL(base, taskID, rawURL string) (*url.URL, error) {
	u, err := netguard.PublicHTTPSURL(rawURL)
	if err != nil {
		return nil, fmt.Errorf("成品下载地址无效")
	}
	origin, err := netguard.PublicHTTPSURL(base)
	if err != nil || !imageTaskID.MatchString(taskID) || u.Scheme != origin.Scheme || !strings.EqualFold(u.Host, origin.Host) || u.EscapedPath() != u.Path {
		return nil, fmt.Errorf("成品地址不是当前服务商任务文件")
	}
	for _, prefix := range []string{
		"/api/v1/image-tasks/" + taskID + "/files/",
		"/api/v1/image-content/" + taskID + "/",
	} {
		if strings.HasPrefix(u.Path, prefix) && imageResultFile.MatchString(strings.TrimPrefix(u.Path, prefix)) {
			return u, nil
		}
	}
	return nil, fmt.Errorf("成品地址不是当前服务商任务文件")
}
