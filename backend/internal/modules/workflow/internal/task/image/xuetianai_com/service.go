package xuetianai

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/filedownload"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/providerfail"
	"backend/internal/pkg/publicerr"
	"bytes"
	"context"
	"encoding/base64"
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

const maxXuetianOutputBytes = 64 << 20

// XuetianGenerator uses synchronous OpenAI-compatible generation and editing.
// No automatic POST retry: a read timeout / 504 may already have incurred cost.
type Generator struct {
	base, key, price string
	client, download *http.Client
	downloadWait     filedownload.WaitFunc
}

func validatePrice(value string) error {
	if !regexp.MustCompile(`^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$`).MatchString(value) || strings.Trim(value, "0.") == "" {
		return fmt.Errorf("每张计费金额须大于 0，最多 6 位小数")
	}
	return nil
}

func New(base, key, price string) (*Generator, error) {
	base = strings.TrimSuffix(strings.TrimRight(strings.TrimSpace(base), "/"), "/v1")
	u, err := netguard.PublicHTTPSURL(base)
	if err != nil || u.Path != "" || u.RawQuery != "" {
		return nil, fmt.Errorf("xuetianai API 地址须为公网 HTTPS 根地址或 /v1")
	}
	key = strings.TrimSpace(key)
	if key == "" || strings.ContainsAny(key, "\r\n") {
		return nil, fmt.Errorf("请填写 xuetianai Token")
	}
	if err := validatePrice(price); err != nil {
		return nil, err
	}
	client := netguard.NewPublicHTTPClient(630 * time.Second)
	// The shared client otherwise times out on response headers after 30 seconds.
	client.Transport.(*http.Transport).ResponseHeaderTimeout = 630 * time.Second
	// The provider's generated image URL may serve a large 4K PNG. Keep the
	// download window aligned with the 630-second generation/API timeout.
	download := filedownload.Client(netguard.NewPublicHTTPClient(filedownload.Timeout))
	return &Generator{base: base, key: key, price: price, client: client, download: download}, nil
}

// Fit UI resolution tiers to xuetianai's pixel/edge limits, preserving aspect ratio.
func XuetianSize(ratio, resolution string) (string, error) {
	if ratio == "" {
		ratio = "1:1"
	}
	if resolution == "" {
		resolution = "1K"
	}
	sizes := map[string][3]string{
		"1:1":  {"1024x1024", "2048x2048", "2880x2880"},
		"16:9": {"1280x720", "2048x1152", "3840x2160"},
		"9:16": {"720x1280", "1152x2048", "2160x3840"},
		"3:2":  {"1152x768", "2016x1344", "3456x2304"},
		"2:3":  {"768x1152", "1344x2016", "2304x3456"},
		"4:3":  {"1024x768", "2048x1536", "3264x2448"},
		"3:4":  {"768x1024", "1536x2048", "2448x3264"},
	}
	tiers := map[string]int{"1K": 0, "2K": 1, "4K": 2}
	index, ok := tiers[resolution]
	values, found := sizes[ratio]
	if !ok || !found {
		return "", fmt.Errorf("不支持的图片比例或分辨率")
	}
	return values[index], nil
}
func xuetianRejected(ctx context.Context, err error) (contract.ImageMediaDTO, error) {
	if e := meter.Report(ctx, "", "failed", meter.Billing{Status: "not_billed"}, meter.TokenUsage{}); e != nil {
		return contract.ImageMediaDTO{}, e
	}
	return contract.ImageMediaDTO{}, err
}

func (g *Generator) Generate(ctx context.Context, r contract.ImageRequestDTO) (contract.ImageMediaDTO, error) {
	if err := ValidateParams(r); err != nil {
		return xuetianRejected(ctx, err)
	}
	if r.Model != "gpt-image-2" || strings.TrimSpace(r.Prompt) == "" || len(r.References) > 14 {
		return xuetianRejected(ctx, fmt.Errorf("xuetianai 请选择 gpt-image-2，填写提示词，参考图最多 14 张"))
	}
	size, err := XuetianSize(r.AspectRatio, r.Resolution)
	if err != nil {
		return xuetianRejected(ctx, err)
	}
	if err := contract.ValidateImageReferenceSizes(r.References); err != nil {
		return xuetianRejected(ctx, err)
	}
	refs := []string{}
	for _, ref := range r.References {
		mime := http.DetectContentType(ref.Data)
		if len(ref.Data) == 0 || len(ref.Data) >= 50<<20 || (mime != "image/png" && mime != "image/jpeg" && mime != "image/webp") {
			return xuetianRejected(ctx, fmt.Errorf("xuetianai 参考图须为 PNG、JPEG 或 WebP，单张小于 50MB，合计小于 80MB"))
		}
		refs = append(refs, "data:"+mime+";base64,"+base64.StdEncoding.EncodeToString(ref.Data))
	}
	path := "/v1/images/generations"
	body := map[string]any{"model": r.Model, "prompt": r.Prompt, "n": 1, "size": size, "response_format": "url"}
	quality, _ := NormalizeQuality(r.Quality)
	if quality == "medium" {
		body["quality"] = "standard"
	} else if quality == "high" {
		body["quality"] = "hd"
	}
	if len(refs) > 0 {
		path = "/v1/images/edits"
		body["image"] = refs
	}
	raw, _ := json.Marshal(body)

	charge := g.price
	if err = meter.Observe(ctx, meter.Usage{Status: "running", EstimatedCost: charge, CostSource: "configured_price"}); err != nil {
		return contract.ImageMediaDTO{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.base+path, bytes.NewReader(raw))
	if err != nil {
		return xuetianRejected(ctx, err)
	}
	req.Header.Set("Authorization", "Bearer "+g.key)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "DreamFactory/1.0")
	resp, err := g.client.Do(req)
	if err != nil {
		return contract.ImageMediaDTO{}, providerfail.Network(err, true)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		// This provider documents these server rejections as unbilled. 504 is ambiguous.
		safe := resp.StatusCode == 500 || resp.StatusCode == 502 || resp.StatusCode == 503
		fault, retry := providerfail.Classify(providerfail.HTTP(resp.StatusCode, true))
		failure := &providerfail.Error{Message: fmt.Sprintf("xuetianai 图片 API HTTP %d", resp.StatusCode), Fault: fault, Retry: retry || safe}
		// Classify a bounded error envelope without persisting arbitrary upstream
		// HTML, credentials or addresses. Retry/billing semantics stay unchanged.
		errorBody, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<10))
		imageCode := publicerr.ImageAPIError(errorBody)
		if imageCode == "unknown" && safe {
			imageCode = "service_busy"
		}
		if imageCode != "unknown" {
			failure.Message += "：" + publicerr.ImageMessage(imageCode)
		}
		if resp.StatusCode == 504 {
			failure.Message += "：等待超时，可能已计费，请核对记录，勿立即重发"
			return contract.ImageMediaDTO{}, failure
		}
		if imageCode == "unknown" && (resp.StatusCode == 400 || resp.StatusCode == 413 || resp.StatusCode == 422) {
			failure.Message += "：请检查提示词、参考图或尺寸参数"
		}
		if resp.StatusCode == 400 || resp.StatusCode == 401 || resp.StatusCode == 403 || resp.StatusCode == 404 || resp.StatusCode == 413 || resp.StatusCode == 422 || resp.StatusCode == 429 || safe {
			return xuetianRejected(ctx, failure)
		}
		return contract.ImageMediaDTO{}, failure
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (45<<20)+1))
	if err != nil {
		return contract.ImageMediaDTO{}, providerfail.Network(err, false)
	}
	var result struct {
		Usage meter.TokenUsage `json:"usage"`
		Data  []struct {
			URL    string `json:"url"`
			Base64 string `json:"b64_json"`
		} `json:"data"`
	}
	if len(data) > 45<<20 || json.Unmarshal(data, &result) != nil || len(result.Data) == 0 {
		return contract.ImageMediaDTO{}, &providerfail.Error{Message: "xuetianai 响应缺少有效图片，请核对服务商记录后重试", Fault: true}
	}
	item := result.Data[0]
	if item.URL == "" && item.Base64 == "" {
		return contract.ImageMediaDTO{}, &providerfail.Error{Message: "xuetianai 未返回图片，请核对服务商记录", Fault: true}
	}
	source := contract.ImageDeliverySource{Protocol: "xuetianai", Base: g.base, URL: item.URL, Inline: item.Base64}
	deferred, err := contract.CheckpointImageDelivery(ctx, source)
	if err != nil {
		return contract.ImageMediaDTO{}, err
	}
	inputTokens, outputTokens := result.Usage.Counts()
	if err = meter.Observe(ctx, meter.Usage{InputTokens: inputTokens, OutputTokens: outputTokens, Tokens: result.Usage.Total, Status: "succeeded", ActualCost: charge, EstimatedCost: charge, Settled: true, CostSource: "configured_price"}); err != nil {
		return contract.ImageMediaDTO{}, err
	}
	if deferred {
		return contract.ImageMediaDTO{Delivery: &source}, nil
	}
	return g.Download(ctx, source)
}

// Download resumes delivery of an existing result; it never calls generation.
func Download(ctx context.Context, source contract.ImageDeliverySource) (contract.ImageMediaDTO, error) {
	g := &Generator{download: filedownload.Client(netguard.NewPublicHTTPClient(filedownload.Timeout))}
	defer g.download.CloseIdleConnections()
	return g.Download(ctx, source)
}

func (g *Generator) Download(ctx context.Context, source contract.ImageDeliverySource) (contract.ImageMediaDTO, error) {
	var content []byte
	var err error
	if source.Inline != "" {
		if int64(len(source.Inline)) > (filedownload.MaxBytes+2)/3*4 {
			return contract.ImageMediaDTO{}, &filedownload.Error{Code: "超过 64MB", Permanent: true}
		}
		content, err = base64.StdEncoding.DecodeString(source.Inline)
	} else {
		if _, e := netguard.PublicHTTPSURL(source.URL); e != nil {
			return contract.ImageMediaDTO{}, &filedownload.Error{Code: "地址无效", Permanent: true}
		}
		downloadCtx, cancel := context.WithTimeout(ctx, filedownload.Timeout)
		defer cancel()
		client := filedownload.Client(g.download)
		defer client.CloseIdleConnections()
		// Signed CDN URLs never receive the provider credential. This synchronous
		// protocol has no task-query endpoint, so only existing-file GETs retry.
		content, err = filedownload.GetResumable(downloadCtx, client, source.URL, nil, g.downloadWait)
	}
	if err != nil {
		return contract.ImageMediaDTO{}, err
	}
	if len(content) == 0 {
		return contract.ImageMediaDTO{}, fmt.Errorf("xuetianai 成品为空，已生成，请核对记录")
	}
	if len(content) > maxXuetianOutputBytes {
		return contract.ImageMediaDTO{}, fmt.Errorf("xuetianai 成品超过 %dMB，已生成，请核对记录", maxXuetianOutputBytes>>20)
	}
	mime, ext, err := filedownload.ValidateImage(content)
	if err != nil {
		filedownload.DiscardCachedFile(ctx)
		return contract.ImageMediaDTO{}, err
	}
	if ext == "gif" {
		return contract.ImageMediaDTO{}, fmt.Errorf("xuetianai 返回内容不是有效图片")
	}
	return contract.ImageMediaDTO{Name: "生成图片." + ext, Mime: mime, Data: content}, nil
}
