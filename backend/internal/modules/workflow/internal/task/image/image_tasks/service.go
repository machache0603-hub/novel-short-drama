package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/providerfail"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

type RequestDTO = contract.ImageRequestDTO
type ReferenceDTO = contract.ImageReferenceDTO
type MediaDTO = contract.ImageMediaDTO

// TaskGenerator implements the unified asynchronous image task protocol.
// Only this server holds the provider key. Reference images remain private.
type Generator struct {
	base, key string
	client    *http.Client
	interval  time.Duration
}

func New(base, key string) (*Generator, error) {
	base = strings.TrimSuffix(strings.TrimRight(strings.TrimSpace(base), "/"), "/api/v1")
	u, err := netguard.PublicHTTPSURL(base)
	if err != nil || u.Path != "" || u.RawQuery != "" {
		return nil, fmt.Errorf("API 地址须为公网 HTTPS 根地址或 /api/v1")
	}
	if strings.TrimSpace(key) == "" || strings.ContainsAny(key, "\r\n") {
		return nil, fmt.Errorf("请填写图片服务分组 API Key")
	}
	return &Generator{base: base, key: strings.TrimSpace(key), client: netguard.NewPublicHTTPClient(time.Minute), interval: 4 * time.Second}, nil
}

var imageTaskID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)

type taskResponse struct {
	Billing meter.Billing    `json:"billing"`
	Usage   meter.TokenUsage `json:"usage"`
	ID      string           `json:"task_id"`
	Status  string           `json:"status"`
	Result  struct {
		Data []struct {
			URL    string `json:"url"`
			Base64 string `json:"b64_json"`
		} `json:"data"`
	} `json:"result"`
}

func (g *Generator) request(ctx context.Context, method, path string, body []byte, key string) (taskResponse, error) {
	var result taskResponse
	req, err := http.NewRequestWithContext(ctx, method, g.base+path, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	req.Header.Set("Authorization", "Bearer "+g.key)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "DreamFactory/1.0")
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	resp, err := g.client.Do(req)
	if err != nil {
		return result, providerfail.Network(err, method == "POST")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		if method == "POST" && (resp.StatusCode == 400 || resp.StatusCode == 401 || resp.StatusCode == 403 || resp.StatusCode == 404 || resp.StatusCode == 422) {
			if e := meter.Report(ctx, "", "failed", meter.Billing{Status: "not_billed"}, meter.TokenUsage{}); e != nil {
				return result, e
			}
		}

		return result, providerfail.HTTP(resp.StatusCode, method == "POST")
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 45<<20))
	if err != nil {
		return result, err
	}
	if err = json.Unmarshal(data, &result); err != nil {
		return result, fmt.Errorf("图片 API 响应无效")
	}
	return result, nil
}
func (g *Generator) Generate(ctx context.Context, r contract.ImageRequestDTO) (contract.ImageMediaDTO, error) {
	if strings.TrimSpace(r.Prompt) == "" {
		return contract.ImageMediaDTO{}, fmt.Errorf("请填写图片提示词")
	}
	if len(r.References) > 14 {
		return contract.ImageMediaDTO{}, fmt.Errorf("参考图最多 14 张")
	}
	size, err := ImageSize(r.AspectRatio, r.Resolution)
	if err != nil {
		return contract.ImageMediaDTO{}, err
	}
	if err := contract.ValidateImageReferenceSizes(r.References); err != nil {
		return contract.ImageMediaDTO{}, err
	}
	images := []string{}
	for _, ref := range r.References {
		if len(ref.Data) == 0 || len(ref.Data) >= 50<<20 || !strings.HasPrefix(http.DetectContentType(ref.Data), "image/") {
			return contract.ImageMediaDTO{}, fmt.Errorf("参考图无效或达到 50MB")
		}
		images = append(images, "data:"+http.DetectContentType(ref.Data)+";base64,"+base64.StdEncoding.EncodeToString(ref.Data))
	}
	body := map[string]any{"model": r.Model, "prompt": r.Prompt, "size": size, "n": 1, "response_format": "url"}
	if strings.TrimSpace(r.Quality) != "" {
		body["quality"] = r.Quality
	}
	if len(images) > 0 {
		body["image"] = images
	}
	data, _ := json.Marshal(body)
	key := make([]byte, 16)
	if _, err = rand.Read(key); err != nil {
		return contract.ImageMediaDTO{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	result, err := g.request(ctx, "POST", "/api/v1/image-tasks", data, hex.EncodeToString(key))
	if err != nil {
		return contract.ImageMediaDTO{}, err
	}
	id := result.ID
	if !imageTaskID.MatchString(id) {
		return contract.ImageMediaDTO{}, fmt.Errorf("未返回有效任务 ID，请先核对服务商任务记录")
	}
	for {
		if err := meter.Report(ctx, id, result.Status, result.Billing, result.Usage); err != nil {
			return contract.ImageMediaDTO{}, err
		}
		switch result.Status {
		case "succeeded":
			if len(result.Result.Data) == 0 {
				return contract.ImageMediaDTO{}, fmt.Errorf("服务商未返回图片")
			}
			item := result.Result.Data[0]
			content, readErr := g.readResult(ctx, id, item.URL, item.Base64)
			if readErr != nil {
				return contract.ImageMediaDTO{}, readErr
			}
			mime := http.DetectContentType(content)
			ext := map[string]string{"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif"}[mime]
			if ext == "" {
				return contract.ImageMediaDTO{}, fmt.Errorf("服务商未返回有效图片")
			}
			return contract.ImageMediaDTO{Name: "生成图片." + ext, Mime: mime, Data: content}, nil
		case "failed":
			return contract.ImageMediaDTO{}, fmt.Errorf("服务商生图失败，请检查提示词与分组权限")
		case "expired":
			return contract.ImageMediaDTO{}, fmt.Errorf("图片已在服务商过期")
		case "succeeded_storage_failed":
			return contract.ImageMediaDTO{}, fmt.Errorf("服务商已生成但保存失败，可能已扣费，请核对任务记录")
		case "queued", "running":
		default:
			return contract.ImageMediaDTO{}, fmt.Errorf("未知图片任务状态，请核对服务商任务记录")
		}
		select {
		case <-ctx.Done():
			return contract.ImageMediaDTO{}, fmt.Errorf("等待图片任务结束，远端任务可能仍在执行，请核对记录后再重试")
		case <-time.After(g.interval):
		}
		result, err = g.request(ctx, "GET", "/api/v1/image-tasks/"+id, nil, "")
		if err != nil {
			return contract.ImageMediaDTO{}, err
		}
	}
}

func (g *Generator) readResult(ctx context.Context, id, rawURL, encoded string) ([]byte, error) {
	if encoded != "" {
		content, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil {
			return nil, fmt.Errorf("成品读取失败")
		}
		return validateImageBytes(content)
	}
	u, err := netguard.PublicHTTPSURL(rawURL)
	if err != nil {
		return nil, fmt.Errorf("成品下载地址无效")
	}
	prefix := "/api/v1/image-tasks/" + id + "/files/"
	if !strings.HasPrefix(rawURL, g.base+prefix) || !regexp.MustCompile(`^[0-9]+\.(png|jpg|jpeg|webp|gif)$`).MatchString(strings.TrimPrefix(u.Path, prefix)) {
		return nil, fmt.Errorf("成品地址不是当前服务商任务文件")
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", g.base+u.RequestURI(), nil)
	req.Header.Set("Authorization", "Bearer "+g.key)
	resp, err := g.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("下载成品失败")
	}
	defer resp.Body.Close()
	content, err := io.ReadAll(io.LimitReader(resp.Body, (64<<20)+1))
	if err != nil {
		return nil, fmt.Errorf("成品读取失败")
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("下载成品 HTTP %d", resp.StatusCode)
	}
	return validateImageBytes(content)
}

func validateImageBytes(content []byte) ([]byte, error) {
	if len(content) == 0 || len(content) > 64<<20 {
		return nil, fmt.Errorf("成品读取失败或超过 64MB")
	}
	return content, nil
}
func ImageSize(ratio, resolution string) (string, error) {
	ratios := map[string][2]int{"1:1": {1, 1}, "16:9": {16, 9}, "9:16": {9, 16}, "3:2": {3, 2}, "2:3": {2, 3}, "4:3": {4, 3}, "3:4": {3, 4}}
	if ratio == "" {
		ratio = "1:1"
	}
	if resolution == "" {
		resolution = "1K"
	}
	r, ok := ratios[ratio]
	if !ok {
		return "", fmt.Errorf("不支持的图片比例")
	}
	edge := map[string]int{"1K": 1024, "2K": 2048, "4K": 4096}[resolution]
	if edge == 0 {
		return "", fmt.Errorf("图片分辨率请选择 1K / 2K / 4K")
	}
	w, h := edge, edge
	if r[0] > r[1] {
		h = edge * r[1] / r[0]
	} else {
		w = edge * r[0] / r[1]
	}
	return fmt.Sprintf("%dx%d", w, h), nil
}
