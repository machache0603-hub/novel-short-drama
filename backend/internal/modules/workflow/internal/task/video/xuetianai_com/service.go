package seedance

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/netguard"
	"backend/internal/pkg/providerfail"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
)

type service struct {
	base, key, model string
	client, download *http.Client
	configErr        error
	interval         time.Duration
}
type taskResult struct {
	Billing meter.Billing    `json:"billing"`
	Usage   meter.TokenUsage `json:"usage"`
	ID      string           `json:"id"`
	TaskID  string           `json:"task_id"`
	Status  string           `json:"status"`
	Content struct {
		URL string `json:"video_url"`
	} `json:"content"`
	Result struct {
		URL string `json:"video_url"`
	} `json:"result"`
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

func New(base, key, model string, resolvers ...netguard.Resolver) *service {
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	if u, err := netguard.PublicHTTPSURL(base); err == nil {
		switch u.Path {
		case "":
			base += "/api/v3"
		case "/api/v3", "/api/v1":
		default:
			// Keep the original value so validation returns a useful error below.
		}
	}
	s := &service{base: base, key: strings.TrimSpace(key), model: model, interval: 4 * time.Second, client: netguard.NewPublicHTTPClient(time.Minute, resolvers...), download: netguard.NewPublicHTTPClient(2*time.Minute, resolvers...)}
	u, err := netguard.PublicHTTPSURL(s.base)
	switch {
	case err != nil:
		s.configErr = fmt.Errorf("API 地址必须是公网 HTTPS 地址")
	case u.Path != "/api/v3" && u.Path != "/api/v1":
		s.configErr = fmt.Errorf("请填写 xuetianai 站点地址或 /api/v3")
	case s.key == "" || strings.ContainsAny(s.key, "\r\n"):
		s.configErr = fmt.Errorf("请配置视频服务分组 API Key")
	case !slices.Contains(Models, model) && !slices.Contains(SupportedModels, model):
		s.configErr = fmt.Errorf("不支持的 Seedance 模型")
	}
	s.download.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return fmt.Errorf("视频重定向过多")
		}
		req.Header.Del("Authorization")
		req.Header.Del("Cookie")
		_, err := netguard.PublicHTTPSURL(req.URL.String())
		return err
	}
	return s
}
func (s *service) Name() string { return "Seedance · " + s.model }
func (s *service) ValidateConfig(ctx context.Context) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return s.configErr
}
func (s *service) request(ctx context.Context, method, path string, body []byte, idempotency string) (taskResult, error) {
	req, err := http.NewRequestWithContext(ctx, method, s.base+path, bytes.NewReader(body))
	if err != nil {
		return taskResult{}, fmt.Errorf("构造视频请求失败")
	}
	req.Header.Set("Authorization", "Bearer "+s.key)
	req.Header.Set("Content-Type", "application/json")
	if idempotency != "" {
		req.Header.Set("Idempotency-Key", idempotency)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return taskResult{}, ctx.Err()
		}
		return taskResult{}, providerfail.Network(err, method == "POST")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		if method == "POST" && (resp.StatusCode == 400 || resp.StatusCode == 401 || resp.StatusCode == 403 || resp.StatusCode == 404 || resp.StatusCode == 422) {
			if e := meter.Report(ctx, "", "failed", meter.Billing{Status: "not_billed"}, meter.TokenUsage{}); e != nil {
				return taskResult{}, e
			}
		}

		return taskResult{}, providerfail.HTTP(resp.StatusCode, method == "POST")
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (1<<20)+1))
	if err != nil || len(data) > 1<<20 {
		return taskResult{}, fmt.Errorf("视频响应读取失败或超限")
	}
	var result taskResult
	if json.Unmarshal(data, &result) != nil {
		return result, fmt.Errorf("视频 API 返回无效 JSON")
	}
	return result, nil
}

var taskID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
var statusName = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9_-]{0,47}$`)

func (s *service) unknownStatus(status string) string {
	// Do not echo arbitrary upstream values: they may contain credentials or signed URLs.
	if !statusName.MatchString(status) || strings.Contains(status, s.key) {
		return "（格式异常，已隐藏）"
	}
	return fmt.Sprintf("%q", status)
}

func (s *service) GenerateVideo(ctx context.Context, req contract.VideoRequestDTO) (contract.VideoMediaDTO, int, error) {
	empty := contract.VideoMediaDTO{}
	if err := s.ValidateConfig(ctx); err != nil {
		return empty, 0, err
	}
	body, err := prepare(s.model, req)
	if err != nil {
		return empty, 0, err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	buf := make([]byte, 16)
	if _, err = rand.Read(buf); err != nil {
		return empty, 0, err
	}
	key := hex.EncodeToString(buf)
	data, _ := json.Marshal(body)
	postPath := "/contents/generations/tasks"
	if strings.HasSuffix(s.base, "/api/v1") {
		postPath = "/video-tasks"
	}
	contract.ReportVideoStage(ctx, "submitting")
	result, err := s.request(ctx, "POST", postPath, data, key)
	if err != nil {
		return empty, 0, err
	}
	if result.ID != "" && result.TaskID != "" && result.ID != result.TaskID {
		return empty, 0, fmt.Errorf("提交响应的任务 ID 冲突，请先检查服务商任务记录再重试")
	}
	id := result.ID
	if id == "" {
		id = result.TaskID
	}
	if !taskID.MatchString(id) {
		return empty, 0, fmt.Errorf("未返回有效任务 ID，请先检查服务商任务记录再重试")
	}
	isSubmission := true
	for {
		if err := meter.Report(ctx, id, result.Status, result.Billing, result.Usage); err != nil {
			return empty, 0, err
		}
		if isSubmission && result.Status != "failed" && (result.Error.Code != "" || result.Error.Message != "") {
			return empty, 0, fmt.Errorf("视频任务 %s 提交响应包含错误，请先检查服务商任务记录再重试", id)
		}
		contract.ReportVideoStage(ctx, "accepted")
		contract.ReportVideoStatus(ctx, result.Status)
		switch result.Status {
		case "succeeded":
			url := result.Content.URL
			if url == "" {
				url = result.Result.URL
			}
			media, err := s.fetch(ctx, url)
			return media, 0, err
		case "failed", "expired", "succeeded_storage_failed", "cancelled":
			return empty, 0, fmt.Errorf("视频任务 %s 状态 %s，请查看服务商任务记录", id, result.Status)
		case "queued", "running":
		case "":
			// Ark-compatible v3 creation returns only an ID; status belongs to the GET response.
			// Keep the actual empty submission status in usage records instead of inventing queued.
			if !isSubmission {
				return empty, 0, fmt.Errorf("视频任务 %s 查询响应缺少 status，请先检查服务商任务记录再重试", id)
			}
			if !strings.HasSuffix(s.base, "/api/v3") {
				return empty, 0, fmt.Errorf("视频任务 %s 提交响应缺少 status，请先检查服务商任务记录再重试", id)
			}
		default:
			return empty, 0, fmt.Errorf("视频任务 %s 返回未知状态 %s，请先检查服务商任务记录再重试", id, s.unknownStatus(result.Status))
		}
		timer := time.NewTimer(s.interval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return empty, 0, fmt.Errorf("视频任务 %s 已停止本地等待，远端仍可能执行和计费: %w", id, ctx.Err())
		case <-timer.C:
		}
		pollPath := "/contents/generations/tasks/" + id
		if strings.HasSuffix(s.base, "/api/v1") {
			pollPath = "/video-tasks/" + id
		}
		result, err = s.request(ctx, "GET", pollPath, nil, "")
		if err != nil {
			return empty, 0, fmt.Errorf("视频任务 %s 查询失败: %w", id, err)
		}
		if (result.ID != "" && result.ID != id) || (result.TaskID != "" && result.TaskID != id) {
			return empty, 0, fmt.Errorf("查询任务 ID 不匹配")
		}
		isSubmission = false
	}
}
func (s *service) fetch(ctx context.Context, raw string) (contract.VideoMediaDTO, error) {
	if _, err := netguard.PublicHTTPSURL(raw); err != nil {
		return contract.VideoMediaDTO{}, fmt.Errorf("视频下载地址无效")
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", raw, nil)
	resp, err := s.download.Do(req)
	if err != nil {
		return contract.VideoMediaDTO{}, fmt.Errorf("视频已生成但下载失败，请及时从服务商保存")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return contract.VideoMediaDTO{}, fmt.Errorf("视频下载失败 HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (200<<20)+1))
	if err != nil || len(data) == 0 || len(data) > 200<<20 {
		return contract.VideoMediaDTO{}, fmt.Errorf("视频下载失败或超过 200MB")
	}
	mime := strings.Split(resp.Header.Get("Content-Type"), ";")[0]
	if !strings.HasPrefix(mime, "video/") {
		if len(data) < 12 || string(data[4:8]) != "ftyp" {
			return contract.VideoMediaDTO{}, fmt.Errorf("返回的产物不是视频文件")
		}
		mime = "video/mp4"
	}
	return contract.VideoMediaDTO{Name: "Seedance.mp4", Mime: mime, Data: data}, nil
}
