package minimaxh3

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
)

const apiPath = "/api/v1/comfyui/comfyui_workflow/"
const maxResponseBytes = 1 << 20
const maxVideoBytes = 200 << 20 // 与资产库单文件上限一致。

type client struct {
	base, key          string
	apiHTTP, mediaHTTP *http.Client
	maxDownload        int64
}

func newClient(base, key string, resolvers ...netguard.Resolver) *client {
	mediaHTTP := netguard.NewPublicHTTPClient(2*time.Minute, resolvers...)
	mediaHTTP.CheckRedirect = mediaRedirect
	return &client{base: base, key: key, apiHTTP: netguard.NewPublicHTTPClient(time.Minute, resolvers...), mediaHTTP: mediaHTTP, maxDownload: maxVideoBytes}
}

func mediaRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= 5 {
		return fmt.Errorf("视频下载重定向次数过多")
	}
	if _, err := netguard.PublicHTTPSURL(req.URL.String()); err != nil {
		return err
	}
	req.Header.Del("Authorization")
	req.Header.Del("Cookie")
	return nil
}

func (c *client) Submit(ctx context.Context, workflow string, body submitRequest) (taskResult, error) {
	if !validID(workflow) {
		return taskResult{}, fmt.Errorf("无效工作流 ID")
	}
	data, err := json.Marshal(body)
	if err != nil {
		return taskResult{}, fmt.Errorf("编码 H3 参数失败: %w", err)
	}
	return c.request(ctx, http.MethodPost, apiPath+workflow, data)
}

func (c *client) Poll(ctx context.Context, taskID string) (taskResult, error) {
	if !validID(taskID) {
		return taskResult{}, fmt.Errorf("无效任务 ID")
	}
	return c.request(ctx, http.MethodGet, apiPath+"result/"+taskID, nil)
}

func (c *client) request(ctx context.Context, method, path string, body []byte) (taskResult, error) {
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, bytes.NewReader(body))
	if err != nil {
		return taskResult{}, fmt.Errorf("构造 H3 请求失败")
	}
	// AutoDL 要求原始 Token，不加 Bearer 前缀；下载 CDN 视频时绝不携带此头。
	req.Header.Set("Authorization", c.key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.apiHTTP.Do(req)
	if err != nil {
		return taskResult{}, safeRequestError(ctx, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return taskResult{}, fmt.Errorf("AutoDL HTTP %d，请检查 ComfyUI 分组令牌、余额及调用日志", resp.StatusCode)
	}
	data, err := readBounded(resp.Body, maxResponseBytes)
	if err != nil {
		if ctx.Err() != nil {
			return taskResult{}, safeRequestError(ctx, err)
		}
		return taskResult{}, fmt.Errorf("读取 H3 响应失败: %w", err)
	}
	var envelope apiResponse
	if json.Unmarshal(data, &envelope) != nil {
		return taskResult{}, fmt.Errorf("AutoDL 返回非预期 JSON 响应")
	}
	if envelope.Code != "Success" {
		return taskResult{}, fmt.Errorf("AutoDL 拒绝请求，请检查 ComfyUI 分组令牌、余额、工作流参数及调用日志")
	}
	return envelope.Data, nil
}

func (c *client) Download(ctx context.Context, result taskResult) (contract.VideoMediaDTO, error) {
	link, err := videoURL(result.Results)
	if err != nil {
		return contract.VideoMediaDTO{}, err
	}
	u, err := netguard.PublicHTTPSURL(link)
	if err != nil {
		return contract.VideoMediaDTO{}, fmt.Errorf("视频下载地址无效: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return contract.VideoMediaDTO{}, fmt.Errorf("构造视频下载请求失败")
	}
	resp, err := c.mediaHTTP.Do(req)
	if err != nil {
		return contract.VideoMediaDTO{}, safeRequestError(ctx, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return contract.VideoMediaDTO{}, fmt.Errorf("视频下载 HTTP %d", resp.StatusCode)
	}
	if resp.ContentLength > c.maxDownload {
		return contract.VideoMediaDTO{}, fmt.Errorf("视频超过下载大小上限")
	}
	data, err := readBounded(resp.Body, c.maxDownload)
	if err != nil {
		if ctx.Err() != nil {
			return contract.VideoMediaDTO{}, safeRequestError(ctx, err)
		}
		return contract.VideoMediaDTO{}, fmt.Errorf("读取视频失败: %w", err)
	}
	// 不相信文件名、CDN Content-Type 或成功状态；拒绝把 HTML/JSON 错误页存为视频。
	mime := http.DetectContentType(data)
	if mime != "video/mp4" && mime != "video/webm" {
		return contract.VideoMediaDTO{}, fmt.Errorf("下载结果不是受支持的 MP4/WebM 视频")
	}
	if err := ctx.Err(); err != nil {
		return contract.VideoMediaDTO{}, err
	}
	name := "minimax-h3.mp4"
	if mime == "video/webm" {
		name = "minimax-h3.webm"
	}
	return contract.VideoMediaDTO{Name: name, Mime: mime, Data: data}, nil
}

func videoURL(results []json.RawMessage) (string, error) {
	for _, raw := range results {
		var link string
		if json.Unmarshal(raw, &link) == nil && link != "" {
			return link, nil
		}
		var item outputResult
		if json.Unmarshal(raw, &item) != nil || item.URL == "" {
			continue
		}
		if item.OutputType != "" && item.OutputType != "output" {
			continue
		}
		if item.Type != "" && item.Type != "video" {
			continue
		}
		if item.FileType != "" && !strings.EqualFold(item.FileType, "mp4") && !strings.EqualFold(item.FileType, "webm") {
			continue
		}
		return item.URL, nil
	}
	return "", fmt.Errorf("H3 成功响应中没有视频结果 URL")
}

func readBounded(reader io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return nil, fmt.Errorf("网络响应读取失败")
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("响应超过大小上限")
	}
	return data, nil
}

// URL 错误可能包含短期签名甚至错误回显的密钥，因此不直接包装远端/网络错误文本。
func safeRequestError(ctx context.Context, err error) error {
	if ctx.Err() != nil {
		return fmt.Errorf("请求已停止: %w", ctx.Err())
	}
	if errors.Is(err, context.Canceled) {
		return fmt.Errorf("请求已取消: %w", context.Canceled)
	}
	for _, reason := range []error{netguard.ErrFakeIP, netguard.ErrNonPublic, netguard.ErrDNS} {
		if errors.Is(err, reason) {
			return reason
		}
	}
	var timeout net.Error
	if errors.As(err, &timeout) && timeout.Timeout() {
		return fmt.Errorf("网络请求超时: %w", context.DeadlineExceeded)
	}
	return fmt.Errorf("网络请求失败，请检查网络连接及公网 HTTPS 地址")
}
