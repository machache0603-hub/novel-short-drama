package videotasks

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
	ID      string           `json:"task_id"`
	Status  string           `json:"status"`
	Result  struct {
		URL string `json:"video_url"`
	} `json:"result"`
	Error struct{ Code, Message string } `json:"error"`
}

func New(base, key, model string, resolvers ...netguard.Resolver) *service {
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	if u, err := netguard.PublicHTTPSURL(base); err == nil && u.Path == "/api/v1" {
		base = strings.TrimSuffix(base, "/api/v1")
	}
	s := &service{base: base, key: strings.TrimSpace(key), model: model, interval: 4 * time.Second, client: netguard.NewPublicHTTPClient(time.Minute, resolvers...), download: netguard.NewPublicHTTPClient(2*time.Minute, resolvers...)}
	u, err := netguard.PublicHTTPSURL(s.base)
	switch {
	case err != nil:
		s.configErr = fmt.Errorf("API 地址必须是公网 HTTPS 地址")
	case u.Path != "" || u.RawQuery != "":
		s.configErr = fmt.Errorf("统一视频 API 地址请填写站点根地址或 /api/v1")
	case s.key == "" || strings.ContainsAny(s.key, "\r\n"):
		s.configErr = fmt.Errorf("请配置视频服务分组 API Key")
	case !slices.Contains(Models, model):
		s.configErr = fmt.Errorf("不支持的统一视频模型")
	}
	s.download.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return fmt.Errorf("视频重定向过多")
		}
		req.Header.Del("Authorization")
		req.Header.Del("Cookie")
		_, e := netguard.PublicHTTPSURL(req.URL.String())
		return e
	}
	return s
}
func (s *service) Name() string { return "统一视频 API · " + s.model }
func (s *service) ValidateConfig(ctx context.Context) error {
	if e := ctx.Err(); e != nil {
		return e
	}
	return s.configErr
}
func (s *service) request(ctx context.Context, method, path string, body []byte, idempotency string) (taskResult, error) {
	r, e := http.NewRequestWithContext(ctx, method, s.base+path, bytes.NewReader(body))
	if e != nil {
		return taskResult{}, fmt.Errorf("构造视频请求失败")
	}
	r.Header.Set("Authorization", "Bearer "+s.key)
	r.Header.Set("Content-Type", "application/json")
	if idempotency != "" {
		r.Header.Set("Idempotency-Key", idempotency)
	}
	resp, e := s.client.Do(r)
	if e != nil {
		if ctx.Err() != nil {
			return taskResult{}, ctx.Err()
		}
		return taskResult{}, providerfail.Network(e, method == "POST")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return taskResult{}, providerfail.HTTP(resp.StatusCode, method == "POST")
	}
	data, e := io.ReadAll(io.LimitReader(resp.Body, (1<<20)+1))
	if e != nil || len(data) > 1<<20 {
		return taskResult{}, fmt.Errorf("视频响应读取失败或超限")
	}
	var out taskResult
	if json.Unmarshal(data, &out) != nil {
		return out, fmt.Errorf("视频 API 返回无效 JSON")
	}
	return out, nil
}

var taskID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)

func (s *service) GenerateVideo(ctx context.Context, req contract.VideoRequestDTO) (contract.VideoMediaDTO, int, error) {
	if e := s.ValidateConfig(ctx); e != nil {
		return contract.VideoMediaDTO{}, 0, e
	}
	body, e := prepare(s.model, req)
	if e != nil {
		return contract.VideoMediaDTO{}, 0, e
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	raw := make([]byte, 16)
	if _, e = rand.Read(raw); e != nil {
		return contract.VideoMediaDTO{}, 0, e
	}
	idem := hex.EncodeToString(raw)
	data, _ := json.Marshal(body)
	contract.ReportVideoStage(ctx, "submitting")
	result, e := s.request(ctx, "POST", "/api/v1/video-tasks", data, idem)
	if e != nil {
		return contract.VideoMediaDTO{}, 0, e
	}
	id := result.ID
	if !taskID.MatchString(id) {
		return contract.VideoMediaDTO{}, 0, fmt.Errorf("未返回有效任务 ID，请先检查服务商任务记录再重试")
	}
	for {
		if e := meter.Report(ctx, id, result.Status, result.Billing, result.Usage); e != nil {
			return contract.VideoMediaDTO{}, 0, e
		}
		contract.ReportVideoStage(ctx, "accepted")
		contract.ReportVideoStatus(ctx, result.Status)
		switch result.Status {
		case "succeeded":
			return s.fetch(ctx, result.Result.URL)
		case "failed", "expired", "succeeded_storage_failed", "cancelled":
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("视频任务 %s 状态 %s，请查看服务商任务记录", id, result.Status)
		case "queued", "running":
		default:
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("视频任务 %s 返回未知状态", id)
		}
		timer := time.NewTimer(s.interval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("视频任务 %s 已停止本地等待，远端仍可能执行和计费: %w", id, ctx.Err())
		case <-timer.C:
		}
		result, e = s.request(ctx, "GET", "/api/v1/video-tasks/"+id, nil, "")
		if e != nil {
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("视频任务 %s 查询失败: %w", id, e)
		}
	}
}
func (s *service) fetch(ctx context.Context, raw string) (contract.VideoMediaDTO, int, error) {
	if _, e := netguard.PublicHTTPSURL(raw); e != nil {
		return contract.VideoMediaDTO{}, 0, fmt.Errorf("视频下载地址无效")
	}
	r, _ := http.NewRequestWithContext(ctx, "GET", raw, nil)
	resp, e := s.download.Do(r)
	if e != nil {
		return contract.VideoMediaDTO{}, 0, fmt.Errorf("视频已生成但下载失败，请及时从服务商保存")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return contract.VideoMediaDTO{}, 0, fmt.Errorf("视频下载失败 HTTP %d", resp.StatusCode)
	}
	data, e := io.ReadAll(io.LimitReader(resp.Body, (200<<20)+1))
	if e != nil || len(data) == 0 || len(data) > 200<<20 {
		return contract.VideoMediaDTO{}, 0, fmt.Errorf("视频下载失败或超过 200MB")
	}
	mime := strings.Split(resp.Header.Get("Content-Type"), ";")[0]
	if !strings.HasPrefix(mime, "video/") {
		if len(data) < 12 || string(data[4:8]) != "ftyp" {
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("返回的产物不是视频文件")
		}
		mime = "video/mp4"
	}
	return contract.VideoMediaDTO{Name: "统一视频.mp4", Mime: mime, Data: data}, 0, nil
}
