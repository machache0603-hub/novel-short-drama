package imagetasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/filedownload"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/providerfail"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptrace"
	"regexp"
	"strings"
	"sync/atomic"
	"time"
)

type RequestDTO = contract.ImageRequestDTO
type ReferenceDTO = contract.ImageReferenceDTO
type MediaDTO = contract.ImageMediaDTO

// TaskGenerator implements the unified asynchronous image task protocol.
// Only this server holds the provider key. Reference images remain private.
type Generator struct {
	base, key    string
	client       *http.Client
	interval     time.Duration
	downloadWait filedownload.WaitFunc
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

const imageSubmissionTimeout = 15 * time.Minute
const imageSubmissionHeaderTimeout = 90 * time.Second

// Uploading original reference files can take several minutes. Give only the
// submission its transfer window; polling keeps the original short deadline.
// Clone the guarded transport without modifying it (or following redirects).
func imageSubmissionClient(api *http.Client) *http.Client {
	client := *api
	client.Timeout = imageSubmissionTimeout
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	if transport, ok := api.Transport.(*http.Transport); ok {
		clone := transport.Clone()
		clone.ResponseHeaderTimeout = imageSubmissionHeaderTimeout
		client.Transport = clone
	}
	return &client
}

type taskResponse struct {
	Billing meter.Billing    `json:"billing"`
	Usage   meter.TokenUsage `json:"usage"`
	ID      string           `json:"task_id"`
	Status  string           `json:"status"`
	Error   taskError        `json:"error"`
	Result  struct {
		Data []struct {
			URL    string `json:"url"`
			Base64 string `json:"b64_json"`
		} `json:"data"`
	} `json:"result"`
}

func (g *Generator) request(ctx context.Context, method, path string, body []byte, key string) (taskResponse, error) {
	var result taskResponse
	var written atomic.Bool
	ctx = httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{WroteRequest: func(info httptrace.WroteRequestInfo) {
		if info.Err == nil {
			written.Store(true)
		}
	}})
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
	client := g.client
	if method == http.MethodPost {
		client = imageSubmissionClient(g.client)
		if _, cloned := client.Transport.(*http.Transport); cloned {
			defer client.CloseIdleConnections()
		}
	}
	resp, err := client.Do(req)
	if err != nil {
		return result, &requestFailure{err: providerfail.Network(err, method == "POST"), temporary: temporaryNetwork(err), reason: networkFailureReason(err), written: written.Load()}
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var detail struct {
			Error   taskError `json:"error"`
			Message string    `json:"message"`
		}
		_ = json.NewDecoder(io.LimitReader(resp.Body, 16<<10)).Decode(&detail)
		if detail.Error.Message == "" {
			detail.Error.Message = detail.Message
		}
		if resp.StatusCode == http.StatusRequestEntityTooLarge {
			detail.Error.Message = "参考图片请求超过上游大小限制，请减少参考图或压缩后重试"
		}
		failure := providerfail.HTTP(resp.StatusCode, method == "POST")
		fault, retry := providerfail.Classify(failure)
		return result, &requestFailure{
			err:       &providerfail.Error{Message: fmt.Sprintf("图片 API HTTP %d：%s", resp.StatusCode, g.failureDetail(detail.Error, "请检查服务商配置或任务记录")), Fault: fault, Retry: retry},
			temporary: resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500,
			after:     retryAfter(resp.Header.Get("Retry-After")),
			status:    resp.StatusCode,
			reason:    "http_error",
			written:   written.Load(),
		}
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 45<<20))
	if err != nil {
		return result, &requestFailure{err: fmt.Errorf("图片 API 响应读取中断"), temporary: true, reason: "response_read", written: written.Load()}
	}
	if err = json.Unmarshal(data, &result); err != nil {
		return result, &requestFailure{err: fmt.Errorf("图片 API 响应无效"), temporary: true, reason: "response_invalid", written: written.Load()}
	}
	return result, nil
}
func (g *Generator) Generate(ctx context.Context, r contract.ImageRequestDTO) (contract.ImageMediaDTO, error) {
	if err := ValidateParams(r); err != nil {
		return contract.ImageMediaDTO{}, err
	}
	if strings.TrimSpace(r.Prompt) == "" {
		return contract.ImageMediaDTO{}, fmt.Errorf("请填写图片提示词")
	}
	if len(r.References) > 14 {
		return contract.ImageMediaDTO{}, fmt.Errorf("参考图最多 14 张")
	}
	size, err := ImageSizeForModel(r.Model, r.AspectRatio, r.Resolution)
	if err != nil {
		return contract.ImageMediaDTO{}, err
	}
	if err := contract.ValidateImageReferenceSizes(r.References); err != nil {
		return contract.ImageMediaDTO{}, err
	}
	images, err := referenceUploadImages(ctx, r.References)
	if err != nil {
		return contract.ImageMediaDTO{}, err
	}
	body := map[string]any{"model": r.Model, "prompt": r.Prompt, "size": size, "n": 1, "response_format": "url"}
	quality, _ := NormalizeQuality(r.Model, r.Quality) // validated before network I/O
	if quality != "" && quality != "auto" {
		body["quality"] = quality
	}
	if len(images) > 0 {
		body["image"] = images
	}
	data, err := json.Marshal(body)
	if err != nil {
		return contract.ImageMediaDTO{}, err
	}
	if len(data) > imageSubmissionMaxBytes {
		return contract.ImageMediaDTO{}, fmt.Errorf("图片请求超过 48MB，请减少参考图或缩短提示词后重试")
	}
	key := make([]byte, 16)
	if _, err = rand.Read(key); err != nil {
		return contract.ImageMediaDTO{}, err
	}
	source := contract.ImageTaskSubmission{Base: g.base, Credential: g.key, IdempotencyKey: hex.EncodeToString(key), Body: data}
	if _, err = contract.CheckpointImageTask(ctx, source); err != nil {
		return contract.ImageMediaDTO{}, err // No generation request has been sent.
	}
	return g.resume(ctx, source, true)
}

// Resume uses only the original task or the original serialized submission.
// It never creates another key or chooses a different provider/model.
func (g *Generator) Resume(ctx context.Context, source contract.ImageTaskSubmission) (contract.ImageMediaDTO, error) {
	return g.resume(ctx, source, false)
}

func (g *Generator) resume(ctx context.Context, source contract.ImageTaskSubmission, firstSubmission bool) (contract.ImageMediaDTO, error) {
	pending := func(err error, delays ...time.Duration) (contract.ImageMediaDTO, error) {
		fault, _ := providerfail.Classify(err)
		delay := time.Duration(0)
		var failure *requestFailure
		if errors.As(err, &failure) {
			delay = failure.after
			if failure.status == http.StatusConflict {
				delay = max(delay, 15*time.Minute)
			}
		}
		for _, requested := range delays {
			delay = max(delay, requested)
		}
		return contract.ImageMediaDTO{}, &contract.ImageTaskPendingError{Err: &pendingFailure{err: &providerfail.Error{Message: err.Error(), Fault: fault, Retry: false}, after: delay}}
	}
	if source.Base != g.base || source.Credential != g.key {
		return pending(fmt.Errorf("图片恢复记录与服务商不匹配"))
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	var result taskResponse
	var err error
	if source.TaskID == "" {
		if source.IdempotencyKey == "" || strings.ContainsAny(source.IdempotencyKey, "\r\n") || !json.Valid(source.Body) {
			return pending(fmt.Errorf("原图片提交记录不完整，不能重新提交"))
		}
		result, err = g.requestWithRetry(ctx, http.MethodPost, "/api/v1/image-tasks", source.Body, source.IdempotencyKey)
		if err != nil {
			var uncertain *uncertainSubmission
			if firstSubmission && !errors.As(err, &uncertain) && definitiveSubmissionFailure(err) {
				if e := meter.Report(ctx, "", "failed", meter.Billing{Status: "not_billed"}, meter.TokenUsage{}); e != nil {
					return pending(e)
				}
				return contract.ImageMediaDTO{}, &contract.ImageTaskTerminalError{Err: err}
			}
			return pending(err)
		}
		if !imageTaskID.MatchString(result.ID) {
			return pending(fmt.Errorf("未返回有效任务 ID，将使用原幂等键继续核对"))
		}
		source.TaskID = result.ID
		if _, err = contract.CheckpointImageTask(ctx, source); err != nil {
			return pending(err)
		}
	} else {
		if !imageTaskID.MatchString(source.TaskID) {
			return pending(fmt.Errorf("无效图片任务 ID"))
		}
		result, err = g.requestWithRetry(ctx, http.MethodGet, "/api/v1/image-tasks/"+source.TaskID, nil, "")
		if err != nil {
			return pending(err)
		}
	}
	id := source.TaskID
	for {
		if result.ID != "" && result.ID != id {
			return pending(fmt.Errorf("查询返回的图片任务 ID 不匹配，继续保留原任务"))
		}
		if result.Status != "succeeded" {
			if err := meter.Report(ctx, id, result.Status, result.Billing, result.Usage); err != nil {
				return pending(err)
			}
		}
		switch result.Status {
		case "succeeded":
			if len(result.Result.Data) == 0 {
				if err := meter.Report(ctx, id, result.Status, result.Billing, result.Usage); err != nil {
					return pending(err)
				}
				return pending(fmt.Errorf("服务商已生成但未返回图片，将继续获取原任务"))
			}
			item := result.Result.Data[0]
			source := contract.ImageDeliverySource{Protocol: "image-tasks", Base: g.base, TaskID: id, URL: item.URL, Inline: item.Base64, Credential: g.key}
			// The accepted task is already durable. Persist its successful usage
			// before handing it to delivery, so a restart cannot keep queued usage
			// while discarding the only task-query recovery record.
			if e := meter.Report(ctx, id, result.Status, result.Billing, result.Usage); e != nil {
				return pending(e)
			}
			deferred, e := contract.CheckpointImageDelivery(ctx, source)
			if e != nil {
				return pending(e)
			}
			if deferred {
				return contract.ImageMediaDTO{Delivery: &source}, nil
			}
			return g.Download(ctx, source)
		case "failed":
			return contract.ImageMediaDTO{}, &contract.ImageTaskTerminalError{Err: fmt.Errorf("服务商图片任务 %s 失败：%s", id, g.failureDetail(result.Error, "请检查提示词与分组权限"))}
		case "expired":
			return pending(fmt.Errorf("图片已在服务商过期，保留原任务待恢复"), 15*time.Minute)
		case "succeeded_storage_failed":
			return pending(fmt.Errorf("服务商已生成但保存失败，保留原任务待恢复"), 15*time.Minute)
		case "queued", "running":
		default:
			return pending(fmt.Errorf("未知图片任务状态，继续保留原任务待核对"), time.Minute)
		}
		select {
		case <-ctx.Done():
			return pending(fmt.Errorf("图片任务查询暂时中断，将继续核对原任务"))
		case <-time.After(g.interval):
		}
		result, err = g.requestWithRetry(ctx, http.MethodGet, "/api/v1/image-tasks/"+id, nil, "")
		if err != nil {
			return pending(err)
		}
	}
}

func Resume(ctx context.Context, source contract.ImageTaskSubmission) (contract.ImageMediaDTO, error) {
	g, err := New(source.Base, source.Credential)
	if err != nil {
		return contract.ImageMediaDTO{}, &contract.ImageTaskPendingError{Err: err}
	}
	defer g.client.CloseIdleConnections()
	return g.Resume(ctx, source)
}

func Download(ctx context.Context, source contract.ImageDeliverySource) (contract.ImageMediaDTO, error) {
	g, err := New(source.Base, source.Credential)
	if err != nil {
		return contract.ImageMediaDTO{}, err
	}
	defer g.client.CloseIdleConnections()
	return g.Download(ctx, source)
}

func (g *Generator) Download(ctx context.Context, source contract.ImageDeliverySource) (contract.ImageMediaDTO, error) {
	if !imageTaskID.MatchString(source.TaskID) {
		return contract.ImageMediaDTO{}, fmt.Errorf("无效图片任务 ID")
	}
	content, err := g.readResult(ctx, source.TaskID, source.URL, source.Inline)
	if err != nil {
		return contract.ImageMediaDTO{}, err
	}
	mime, ext, err := filedownload.ValidateImage(content)
	if err != nil {
		filedownload.DiscardCachedFile(ctx)
		return contract.ImageMediaDTO{}, err
	}
	return contract.ImageMediaDTO{Name: "生成图片." + ext, Mime: mime, Data: content}, nil
}

func ImageSize(ratio, resolution string) (string, error) {
	ratios := map[string][2]int{"1:1": {1, 1}, "16:9": {16, 9}, "9:16": {9, 16}, "3:2": {3, 2}, "2:3": {2, 3}, "4:3": {4, 3}, "3:4": {3, 4}, "4:5": {4, 5}, "5:4": {5, 4}, "21:9": {21, 9}}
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
