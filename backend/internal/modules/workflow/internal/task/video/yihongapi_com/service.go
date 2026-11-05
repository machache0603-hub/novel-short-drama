package yihong

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/providerfail"
)

type service struct {
	base, key, model         string
	client, upload, download *http.Client
	configErr                error
	interval, pollTimeout    time.Duration
}

func client(timeout time.Duration, resolvers ...netguard.Resolver) *http.Client {
	c := netguard.NewPublicHTTPClient(timeout, resolvers...)
	if transport, ok := c.Transport.(*http.Transport); ok {
		transport.ResponseHeaderTimeout = timeout
	}
	return c
}

func New(base, key, model string, resolvers ...netguard.Resolver) *service {
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	base = strings.TrimSuffix(base, "/v1")
	s := &service{base: base, key: strings.TrimSpace(key), model: model, interval: 15 * time.Second, pollTimeout: 45 * time.Minute,
		client: client(120*time.Second, resolvers...), upload: client(300*time.Second, resolvers...), download: client(600*time.Second, resolvers...)}
	u, err := netguard.PublicHTTPSURL(base)
	_, known := spec(model)
	switch {
	case err != nil:
		s.configErr = fmt.Errorf("易红 API 地址必须为 https://yihongapi.com 或 https://yihongapi.com/v1")
	case u.Host != "yihongapi.com" || u.Path != "" || u.RawQuery != "":
		s.configErr = fmt.Errorf("易红 API 地址请填写 https://yihongapi.com 或 https://yihongapi.com/v1")
	case !strings.HasPrefix(s.key, "sk-") || len(s.key) <= 3 || strings.ContainsAny(s.key, " \t\r\n"):
		s.configErr = fmt.Errorf("请配置以 sk- 开头的易红 API Key")
	case !known:
		s.configErr = fmt.Errorf("不支持的易红 Seedance 模型，请核对大小写和空格")
	}
	s.download.CheckRedirect = downloadRedirect
	return s
}

func downloadRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= 5 {
		return fmt.Errorf("视频下载重定向过多")
	}
	// The content endpoint can redirect to storage; credentials never follow that redirect.
	req.Header.Del("Authorization")
	req.Header.Del("Cookie")
	_, err := netguard.PublicHTTPSURL(req.URL.String())
	return err
}

func (s *service) Name() string { return "易红 API · " + s.model }
func (s *service) ValidateConfig(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return s.configErr
}

type apiError struct {
	status  int
	message string
}

func (e *apiError) Error() string { return e.message }
func (s *service) safeMessage(message string) string {
	message = strings.ReplaceAll(message, s.key, "[已隐藏]")
	runes := []rune(message)
	if len(runes) > 500 {
		message = string(runes[:500])
	}
	return message
}

func (s *service) jsonRequest(ctx context.Context, c *http.Client, method, path, contentType string, body io.Reader, out any) error {
	r, err := http.NewRequestWithContext(ctx, method, s.base+path, body)
	if err != nil {
		return fmt.Errorf("构造易红请求失败")
	}
	r.Header.Set("Authorization", "Bearer "+s.key)
	if contentType != "" {
		r.Header.Set("Content-Type", contentType)
	}
	resp, err := c.Do(r)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return &apiError{message: "易红网络请求失败，任务受理情况可能未知，请勿重复提交"}
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, (1<<20)+1))
	if err != nil || len(data) > 1<<20 {
		return &apiError{message: "易红响应读取失败或超限，请勿重复提交"}
	}
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusAccepted {
		var detail struct {
			Message string `json:"message"`
			Error   struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		_ = json.Unmarshal(data, &detail)
		message := detail.Message
		if message == "" {
			message = detail.Error.Message
		}
		return &apiError{status: resp.StatusCode, message: fmt.Sprintf("易红 HTTP %d：%s", resp.StatusCode, s.safeMessage(message))}
	}
	if json.Unmarshal(data, out) != nil {
		return &apiError{message: "易红返回无效 JSON，请勿重复提交"}
	}
	return nil
}

// Upload sequentially and stream multipart data, avoiding a second copy of large media files.
func (s *service) uploadMedia(ctx context.Context, item contract.MediaInputDTO) (string, error) {
	if len(item.Data) == 0 {
		return item.URL, nil
	}
	var header bytes.Buffer
	w := multipart.NewWriter(&header)
	name := filepath.Base(strings.ReplaceAll(item.Name, "\\", "/"))
	if name == "" || name == "." {
		name = "reference"
	}
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", mime.FormatMediaType("form-data", map[string]string{"name": "file", "filename": name}))
	h.Set("Content-Type", strings.ToLower(strings.TrimSpace(strings.Split(item.Mime, ";")[0])))
	if _, err := w.CreatePart(h); err != nil {
		return "", fmt.Errorf("构造参考素材上传失败")
	}
	prefix := append([]byte(nil), header.Bytes()...)
	header.Reset()
	if err := w.Close(); err != nil {
		return "", err
	}
	body := io.MultiReader(bytes.NewReader(prefix), bytes.NewReader(item.Data), bytes.NewReader(header.Bytes()))
	var result struct {
		URL string `json:"url"`
	}
	if err := s.jsonRequest(ctx, s.upload, "POST", "/v1/uploads", w.FormDataContentType(), body, &result); err != nil {
		return "", fmt.Errorf("参考素材上传失败：%w", err)
	}
	if _, err := netguard.PublicHTTPSURL(result.URL); err != nil {
		return "", fmt.Errorf("易红上传接口未返回有效的公网 HTTPS 链接")
	}
	return result.URL, nil
}

func (s *service) references(ctx context.Context, req contract.VideoRequestDTO, body *submitRequest) error {
	// Reuse a selected frame within this request; URLs are never persisted as private asset URLs.
	cache := map[string]string{}
	uploads := func(items []contract.MediaInputDTO) ([]string, error) {
		var urls []string
		for _, item := range items {
			url, ok := cache[item.AssetID]
			if !ok || item.AssetID == "" {
				var err error
				url, err = s.uploadMedia(ctx, item)
				if err != nil {
					return nil, err
				}
				if item.AssetID != "" {
					cache[item.AssetID] = url
				}
			}
			urls = append(urls, url)
		}
		return urls, nil
	}
	var err error
	if body.Images, err = uploads(req.Images); err != nil {
		return err
	}
	if body.Videos, err = uploads(req.Videos); err != nil {
		return err
	}
	if body.Audios, err = uploads(req.Audios); err != nil {
		return err
	}
	if req.Params.Mode == "first" || req.Params.Mode == "frames" {
		body.Media = []mediaItem{{Type: "first_frame", URL: body.Images[0]}}
		if req.Params.Mode == "frames" {
			body.Media = append(body.Media, mediaItem{Type: "last_frame", URL: body.Images[1]})
		}
		body.Images = nil
	}
	return nil
}

type taskResult struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	Error  struct {
		Message string `json:"message"`
	} `json:"error"`
}

var taskID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)

func (s *service) GenerateVideo(ctx context.Context, req contract.VideoRequestDTO) (contract.VideoMediaDTO, int, error) {
	if err := s.ValidateConfig(ctx); err != nil {
		return contract.VideoMediaDTO{}, 0, err
	}
	body, req, err := prepare(s.model, req)
	if err != nil {
		return contract.VideoMediaDTO{}, 0, err
	}
	if err = s.references(ctx, req, &body); err != nil {
		return contract.VideoMediaDTO{}, 0, err
	}
	data, _ := json.Marshal(body)
	var result taskResult
	contract.ReportVideoStage(ctx, "submitting")
	if err = s.jsonRequest(ctx, s.client, "POST", "/v1/videos", "application/json", bytes.NewReader(data), &result); err != nil {
		var api *apiError
		retry := errors.As(err, &api) && api.status == 503
		fault := api == nil || api.status == 0 || api.status == 401 || api.status == 403 || api.status == 404 || api.status == 429 || api.status >= 500
		if retry {
			timer := time.NewTimer(time.Minute)
			defer timer.Stop()
			select {
			case <-ctx.Done():
				return contract.VideoMediaDTO{}, 0, ctx.Err()
			case <-timer.C:
			}
		}
		// Only a documented unaccepted 503 can advance to another configured route.
		return contract.VideoMediaDTO{}, 0, &providerfail.Error{Message: err.Error(), Fault: fault, Retry: retry}
	}
	id := result.ID
	if !taskID.MatchString(id) {
		return contract.VideoMediaDTO{}, 0, fmt.Errorf("易红未返回有效任务 ID，请先核对服务商记录，勿重复提交")
	}
	duration := req.Params.DurationSec
	if err = meter.Observe(ctx, meter.Usage{TaskID: id, Status: "queued", DurationSec: duration}); err != nil {
		return contract.VideoMediaDTO{}, 0, err
	}
	// The generation deadline starts after upload/submission; downloading has its own 600s limit.
	pollCtx, cancel := context.WithTimeout(ctx, s.pollTimeout)
	defer cancel()
	for {
		status := result.Status
		switch status {
		case "completed":
			status = "succeeded"
		case "in_progress":
			status = "running"
		case "queued", "failed":
		default:
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("易红任务 %s 返回未知状态，请用此 ID 查询，勿重复提交", id)
		}
		if err = meter.Observe(ctx, meter.Usage{TaskID: id, Status: status, DurationSec: duration}); err != nil {
			return contract.VideoMediaDTO{}, 0, err
		}
		contract.ReportVideoStatus(ctx, status)
		if status == "failed" {
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("易红任务 %s 生成失败：%s", id, s.safeMessage(result.Error.Message))
		}
		if status == "succeeded" {
			media, err := s.fetch(ctx, id)
			return media, 0, err
		}
		for {
			timer := time.NewTimer(s.interval)
			select {
			case <-pollCtx.Done():
				timer.Stop()
				return contract.VideoMediaDTO{}, 0, fmt.Errorf("易红任务 %s 已停止本地等待，远端可能仍在执行；请用此 ID 继续查询，勿重复提交：%w", id, pollCtx.Err())
			case <-timer.C:
			}
			var next taskResult
			err = s.jsonRequest(pollCtx, s.client, "GET", "/v1/videos/"+id, "", nil, &next)
			if err == nil {
				result = next
				break
			}
			var api *apiError
			if pollCtx.Err() != nil {
				continue
			}
			if !errors.As(err, &api) || api.status != 0 && api.status != 429 && api.status < 500 {
				return contract.VideoMediaDTO{}, 0, fmt.Errorf("易红任务 %s 查询失败：%w", id, err)
			}
			// Retry reads only. Never submit a second paid task on transient polling failures.
		}
		if result.ID != "" && result.ID != id {
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("易红查询返回了不同的任务 ID，已停止处理")
		}
	}
}

func (s *service) fetch(ctx context.Context, id string) (contract.VideoMediaDTO, error) {
	r, _ := http.NewRequestWithContext(ctx, "GET", s.base+"/v1/videos/"+id+"/content", nil)
	r.Header.Set("Authorization", "Bearer "+s.key)
	resp, err := s.download.Do(r)
	if err != nil {
		return contract.VideoMediaDTO{}, fmt.Errorf("易红任务 %s 已生成但下载失败，请及时按此 ID 保存成片", id)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return contract.VideoMediaDTO{}, fmt.Errorf("易红任务 %s 下载失败 HTTP %d", id, resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (200<<20)+1))
	if err != nil || len(data) < 12 || len(data) > 200<<20 {
		return contract.VideoMediaDTO{}, fmt.Errorf("易红任务 %s 下载失败或成片超过本站 200MB 限制", id)
	}
	if string(data[4:8]) != "ftyp" {
		return contract.VideoMediaDTO{}, fmt.Errorf("易红任务 %s 下载内容不是有效 MP4", id)
	}
	return contract.VideoMediaDTO{Name: "易红视频.mp4", Mime: "video/mp4", Data: data}, nil
}
