package miaowu

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/providerfail"
)

type service struct {
	base, key, model                   string
	client, download                   *http.Client
	configErr                          error
	catalog                            *contract.CatalogVideoModel
	catalogRequired                    bool
	interval, maxInterval, pollTimeout time.Duration
}

func client(timeout time.Duration, resolvers ...netguard.Resolver) *http.Client {
	c := netguard.NewPublicHTTPClient(timeout, resolvers...)
	if t, ok := c.Transport.(*http.Transport); ok {
		t.ResponseHeaderTimeout = timeout
	}
	return c
}
func New(base, key, model string, resolvers ...netguard.Resolver) *service {
	base = strings.TrimSuffix(strings.TrimRight(strings.TrimSpace(base), "/"), "/v1")
	s := &service{base: base, key: strings.TrimSpace(key), model: model, interval: 2 * time.Second, maxInterval: 10 * time.Second, pollTimeout: 90 * time.Minute,
		client: client(120*time.Second, resolvers...), download: client(600*time.Second, resolvers...)}
	u, err := netguard.PublicHTTPSURL(base)
	switch {
	case err != nil:
		s.configErr = fmt.Errorf("喵呜 API 地址须为 https://api.miaowuai.store（可带 /v1）")
	case u.Host != "api.miaowuai.store" || u.Path != "" || u.RawQuery != "":
		s.configErr = fmt.Errorf("喵呜 API 地址须为 https://api.miaowuai.store（可带 /v1）")
	case s.key == "" || strings.ContainsAny(s.key, " \t\r\n"):
		s.configErr = fmt.Errorf("请配置有效的喵呜 API Key")
	case !slices.Contains(Models(), model):
		s.configErr = fmt.Errorf("不支持的喵呜 Seedance 模型，请核对型号名称")
	}
	s.download.CheckRedirect = downloadRedirect
	return s
}

// NewWithCatalog accepts only a supported snapshot belonging to this exact
// model. A missing entry represents a model no longer advertised upstream.
func NewWithCatalog(base, key, model string, entry *contract.CatalogVideoModel, resolvers ...netguard.Resolver) *service {
	s := New(base, key, Models()[0], resolvers...)
	s.model = model
	s.catalogRequired = true
	if entry != nil {
		copy := contract.CloneCatalogVideoModel(*entry)
		s.catalog = &copy
	}
	if s.configErr == nil {
		switch {
		case entry == nil:
			s.configErr = fmt.Errorf("喵呜上游目录中没有此型号，请同步模型目录并重新选择")
		case entry.Model != model || !seedanceModelID(model):
			s.configErr = fmt.Errorf("喵呜模型目录与请求型号不一致")
		case entry.Error != "":
			s.configErr = fmt.Errorf("喵呜型号暂不能自动接入：%s", entry.Error)
		case !validCatalogModes(*entry):
			s.configErr = fmt.Errorf("喵呜模型参数目录无效，请重新同步")
		}
	}
	return s
}
func (s *service) Name() string { return "喵呜 API · " + s.model }
func (s *service) ValidateConfig(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return s.configErr
}
func downloadRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= 5 {
		return fmt.Errorf("视频下载重定向过多")
	}
	req.Header.Del("Authorization")
	req.Header.Del("Cookie")
	_, err := netguard.PublicHTTPSURL(req.URL.String())
	return err
}

type apiError struct {
	status  int
	message string
}

func (e *apiError) Error() string { return e.message }

var diagnosticURL = regexp.MustCompile(`https?://[^\s"<>]+`)

func (s *service) safeMessage(message string) string {
	if s.key != "" {
		message = strings.ReplaceAll(message, s.key, "[已隐藏]")
	}
	message = diagnosticURL.ReplaceAllStringFunc(message, func(raw string) string {
		u, err := url.Parse(raw)
		if err != nil {
			return "[链接已隐藏]"
		}
		u.User, u.RawQuery, u.Fragment = nil, "", ""
		return u.String()
	})
	runes := []rune(message)
	if len(runes) > 1000 {
		return string(runes[:1000])
	}
	return message
}
func errorMessage(data []byte) string {
	var plain string
	if json.Unmarshal(data, &plain) == nil {
		return plain
	}
	var detail struct {
		Message string          `json:"message"`
		Error   json.RawMessage `json:"error"`
	}
	if json.Unmarshal(data, &detail) != nil {
		return "服务商未提供可读错误信息"
	}
	if detail.Message != "" {
		return detail.Message
	}
	if len(detail.Error) > 0 && string(detail.Error) != "null" {
		return errorMessage(detail.Error)
	}
	return "服务商未提供具体原因"
}
func (s *service) jsonRequest(ctx context.Context, method, path string, body io.Reader, out any) error {
	r, err := http.NewRequestWithContext(ctx, method, s.base+path, body)
	if err != nil {
		return fmt.Errorf("构造喵呜请求失败")
	}
	r.Header.Set("Authorization", "Bearer "+s.key)
	if body != nil {
		r.Header.Set("Content-Type", "application/json")
	}
	resp, err := s.client.Do(r)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return &apiError{message: "喵呜网络请求失败，受理情况可能未知，请勿重复提交"}
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, (1<<20)+1))
	if err != nil || len(data) > 1<<20 {
		return &apiError{message: "喵呜响应读取失败或超限，请勿重复提交"}
	}
	if resp.StatusCode != 200 && resp.StatusCode != 202 {
		return &apiError{status: resp.StatusCode, message: fmt.Sprintf("喵呜 HTTP %d：%s", resp.StatusCode, s.safeMessage(errorMessage(data)))}
	}
	if json.Unmarshal(data, out) != nil {
		return &apiError{message: "喵呜返回无效 JSON，请勿重复提交"}
	}
	return nil
}

type taskResult struct {
	ID     string          `json:"id"`
	Status string          `json:"status"`
	URL    string          `json:"url"`
	Error  json.RawMessage `json:"error"`
}

var taskID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)

func (s *service) GenerateVideo(ctx context.Context, req contract.VideoRequestDTO) (contract.VideoMediaDTO, int, error) {
	if err := s.ValidateConfig(ctx); err != nil {
		return contract.VideoMediaDTO{}, 0, err
	}
	body, err := prepareWithModes(s.model, s.modelModes(), req)
	if err != nil {
		return contract.VideoMediaDTO{}, 0, err
	}
	data, _ := json.Marshal(body)
	var result taskResult
	contract.ReportVideoStage(ctx, "submitting")
	if err = s.jsonRequest(ctx, "POST", "/v1/videos", bytes.NewReader(data), &result); err != nil {
		var api *apiError
		fault := !errors.As(err, &api) || api.status == 0 || api.status == 401 || api.status == 403 || api.status == 404 || api.status == 429 || api.status >= 500
		// 未公布提交幂等机制；不以超时或 5xx 为由重新提交付费任务。
		return contract.VideoMediaDTO{}, 0, &providerfail.Error{Message: err.Error(), Fault: fault, Retry: false}
	}
	id := result.ID
	if !taskID.MatchString(id) {
		return contract.VideoMediaDTO{}, 0, fmt.Errorf("喵呜未返回有效任务 ID，请核对服务商记录，勿重复提交")
	}
	observe := func(status string) error {
		return meter.Observe(ctx, meter.Usage{TaskID: id, Status: status, DurationSec: body.Seconds, Resolution: body.Resolution})
	}
	if err = observe("queued"); err != nil {
		return contract.VideoMediaDTO{}, 0, err
	}
	if result.Status == "" {
		result.Status = "queued"
	}
	pollCtx, cancel := context.WithTimeout(ctx, s.pollTimeout)
	defer cancel()
	delay := s.interval
	for {
		status := result.Status
		switch status {
		case "completed":
			status = "succeeded"
		case "in_progress":
			status = "running"
		case "queued", "failed":
		default:
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("喵呜任务 %s 返回未知状态，请按此 ID 核对，勿重复提交", id)
		}
		if err = observe(status); err != nil {
			return contract.VideoMediaDTO{}, 0, err
		}
		contract.ReportVideoStatus(ctx, status)
		if status == "failed" {
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("喵呜任务 %s 生成失败：%s", id, s.safeMessage(errorMessage(result.Error)))
		}
		if status == "succeeded" {
			media, err := s.fetch(ctx, id, result.URL)
			return media, 0, err
		}
		for {
			timer := time.NewTimer(delay)
			select {
			case <-pollCtx.Done():
				timer.Stop()
				return contract.VideoMediaDTO{}, 0, fmt.Errorf("喵呜任务 %s 已停止本地等待，远端可能仍在执行；请按此 ID 继续查询，勿重复提交：%w", id, pollCtx.Err())
			case <-timer.C:
			}
			delay = min(delay*2, s.maxInterval)
			var next taskResult
			err = s.jsonRequest(pollCtx, "GET", "/v1/videos/"+id, nil, &next)
			if err == nil {
				if next.ID != "" && next.ID != id {
					return contract.VideoMediaDTO{}, 0, fmt.Errorf("喵呜查询返回了不同的任务 ID，已停止处理")
				}
				result = next
				break
			}
			var api *apiError
			if pollCtx.Err() != nil {
				continue
			}
			if !errors.As(err, &api) || api.status != 0 && api.status != 429 && api.status < 500 {
				return contract.VideoMediaDTO{}, 0, fmt.Errorf("喵呜任务 %s 查询失败：%w", id, err)
			}
		}
	}
}

func (s *service) fetch(ctx context.Context, id, raw string) (contract.VideoMediaDTO, error) {
	contentPath := "/v1/dream/tasks/" + id + "/content"
	if raw == "" {
		raw = contentPath
	}
	if strings.HasPrefix(raw, "/") && !strings.HasPrefix(raw, "//") {
		raw = s.base + raw
	}
	u, err := netguard.PublicHTTPSURL(raw)
	if err != nil {
		return contract.VideoMediaDTO{}, fmt.Errorf("喵呜任务 %s 未返回有效的 HTTPS 成片地址", id)
	}
	r, _ := http.NewRequestWithContext(ctx, "GET", u.String(), nil)
	base, _ := url.Parse(s.base)
	if u.Host == base.Host && (u.Path == contentPath || u.Path == "/v1/videos/"+id+"/content") {
		r.Header.Set("Authorization", "Bearer "+s.key)
	}
	resp, err := s.download.Do(r)
	if err != nil {
		return contract.VideoMediaDTO{}, fmt.Errorf("喵呜任务 %s 已生成但下载失败，请及时按此 ID 保存成片", id)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return contract.VideoMediaDTO{}, fmt.Errorf("喵呜任务 %s 下载失败 HTTP %d", id, resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (200<<20)+1))
	if err != nil || len(data) < 12 || len(data) > 200<<20 {
		return contract.VideoMediaDTO{}, fmt.Errorf("喵呜任务 %s 下载失败或成片超过本站 200MB 限制", id)
	}
	if string(data[4:8]) != "ftyp" {
		return contract.VideoMediaDTO{}, fmt.Errorf("喵呜任务 %s 下载内容不是有效 MP4", id)
	}
	return contract.VideoMediaDTO{Name: "喵呜视频.mp4", Mime: "video/mp4", Data: data}, nil
}
