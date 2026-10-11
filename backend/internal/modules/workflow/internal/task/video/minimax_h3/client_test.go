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
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
)

type fakeIPResolver struct{ calls int }

func (r *fakeIPResolver) LookupIPAddr(context.Context, string) ([]net.IPAddr, error) {
	r.calls++
	return []net.IPAddr{{IP: net.ParseIP("198.18.0.42")}}, nil
}

func TestNetworkReasonsAndResolverIsolation(t *testing.T) {
	for _, reason := range []error{netguard.ErrFakeIP, netguard.ErrDNS, netguard.ErrNonPublic} {
		err := safeRequestError(context.Background(), &url.Error{Op: "Get", URL: "https://example.com?signature=secret", Err: fmt.Errorf("含敏感信息 secret: %w", reason)})
		if !errors.Is(err, reason) || strings.Contains(err.Error(), "secret") {
			t.Fatalf("网络原因丢失或泄露: %v", err)
		}
	}
	resolver := &fakeIPResolver{}
	c := newClient("https://api.example.com", "test-token", resolver)
	if _, err := c.Submit(context.Background(), TextWorkflow, submitRequest{Prompt: "镜头"}); !errors.Is(err, netguard.ErrFakeIP) {
		t.Fatalf("提交未使用指定 DNS: %v", err)
	}
	if _, err := c.Poll(context.Background(), "task-1"); !errors.Is(err, netguard.ErrFakeIP) {
		t.Fatalf("轮询未使用指定 DNS: %v", err)
	}
	_, err := c.Download(context.Background(), taskResult{Results: []json.RawMessage{json.RawMessage(`"https://cdn.example.com/video?signature=secret"`)}})
	if !errors.Is(err, netguard.ErrFakeIP) || strings.Contains(err.Error(), "secret") {
		t.Fatalf("下载未使用指定 DNS 或泄露签名: %v", err)
	}
	if resolver.calls != 3 {
		t.Fatalf("请求不应重试: %d", resolver.calls)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

// 使用本地 HTTP 服务验证实际编码/响应；仅测试 transport 将虚拟公网域名转到本机。
func localClient(t *testing.T, handler http.HandlerFunc) *client {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	target, _ := url.Parse(server.URL)
	transport := &http.Transport{}
	t.Cleanup(transport.CloseIdleConnections)
	forward := roundTripFunc(func(req *http.Request) (*http.Response, error) {
		clone := req.Clone(req.Context())
		clone.URL.Scheme, clone.URL.Host = target.Scheme, target.Host
		return transport.RoundTrip(clone)
	})
	c := newClient("https://api.example.com", "test-token")
	c.apiHTTP.Transport, c.mediaHTTP.Transport = forward, forward
	return c
}

func mp4Bytes() []byte {
	return []byte{0, 0, 0, 24, 'f', 't', 'y', 'p', 'm', 'p', '4', '2', 0, 0, 0, 0, 'm', 'p', '4', '2', 'i', 's', 'o', 'm'}
}

func TestHTTPAsyncFlowAndAuthIsolation(t *testing.T) {
	for _, success := range []string{"SUCCESS", "completed"} {
		t.Run(success, func(t *testing.T) {
			posts, polls, downloads := 0, 0, 0
			c := localClient(t, func(w http.ResponseWriter, r *http.Request) {
				if strings.HasPrefix(r.URL.Path, apiPath) {
					if r.Header.Get("Authorization") != "test-token" || r.Header.Get("Content-Type") != "application/json" {
						t.Error("未按 AutoDL 原始 Token 协议鉴权")
					}
				}
				switch r.URL.Path {
				case apiPath + TextWorkflow:
					posts++
					if r.Method != http.MethodPost {
						t.Error("提交方法错误")
					}
					var body map[string]any
					if json.NewDecoder(r.Body).Decode(&body) != nil || len(body) != 3 || body["prompt"] != "镜头" || body["resolution"] != "480p竖" || body["duration"] != float64(5) {
						t.Errorf("请求参数不符文档: %+v", body)
					}
					fmt.Fprint(w, `{"code":"Success","data":{"task_id":"task-1","status":"QUEUED"}}`)
				case apiPath + "result/task-1":
					polls++
					if r.Method != http.MethodGet {
						t.Error("查询方法错误")
					}
					if polls == 1 {
						fmt.Fprint(w, `{"code":"Success","data":{"task_id":"task-1","status":"RUNNING","results":[]}}`)
						return
					}
					fmt.Fprintf(w, `{"code":"Success","data":{"task_id":"task-1","status":%q,"results":[{"url":"https://cdn.example.com/preview.png","type":"image"},{"url":"https://cdn.example.com/video?signature=private","type":"video","file_type":"mp4","output_type":"output"}]}}`, success)
				case "/video":
					downloads++
					if r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
						t.Error("凭证泄露给 CDN")
					}
					if r.URL.Query().Get("signature") != "private" {
						t.Error("视频签名参数丢失")
					}
					w.Header().Set("Content-Type", "application/octet-stream")
					w.Write(mp4Bytes())
				default:
					t.Errorf("非预期请求: %s", r.URL.Path)
					w.WriteHeader(404)
				}
			})
			media, tokens, err := testService(c).GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "镜头", Params: contract.VideoParamsDTO{DurationSec: 5, Resolution: "480p", AspectRatio: "9:16"}})
			if err != nil || media.Mime != "video/mp4" || !bytes.Equal(media.Data, mp4Bytes()) || tokens != 0 || posts != 1 || polls != 2 || downloads != 1 {
				t.Fatalf("异步 HTTP 流程失败: %v (%d/%d/%d)", err, posts, polls, downloads)
			}
		})
	}
}

func TestAPIErrorHandling(t *testing.T) {
	for _, tt := range []struct {
		name   string
		status int
		body   string
	}{
		{"鉴权失败", 401, "test-token"}, {"限流", 429, "test-token"}, {"服务故障", 503, "test-token"},
		{"HTTP成功业务失败", 200, `{"code":"Failed","msg":"test-token"}`},
		{"响应格式异常", 200, `<html>test-token</html>`},
		{"超大响应", 200, strings.Repeat("x", maxResponseBytes+1)},
	} {
		t.Run(tt.name, func(t *testing.T) {
			calls := 0
			c := localClient(t, func(w http.ResponseWriter, r *http.Request) {
				calls++
				w.WriteHeader(tt.status)
				io.WriteString(w, tt.body)
			})
			_, _, err := testService(c).GenerateVideo(context.Background(), contract.VideoRequestDTO{Prompt: "镜头"})
			if err == nil || calls != 1 || strings.Contains(err.Error(), "test-token") {
				t.Fatalf("未拒绝异常、重复提交或泄露密钥: %v (%d)", err, calls)
			}
		})
	}
}

func TestDownloadGuards(t *testing.T) {
	for _, tt := range []struct {
		name, result, body string
		status             int
		limit              int64
		calls              int
	}{
		{"空结果", `[]`, "", 200, 200, 0},
		{"非视频结果", `[{"url":"https://cdn.example.com/a","type":"image"}]`, "", 200, 200, 0},
		{"预览不是产物", `[{"url":"https://cdn.example.com/a","type":"video","output_type":"temp"}]`, "", 200, 200, 0},
		{"内网地址", `["https://127.0.0.1/video"]`, "", 200, 200, 0},
		{"HTTP地址", `["http://cdn.example.com/video"]`, "", 200, 200, 0},
		{"错误页", `["https://cdn.example.com/video"]`, "<html>不是视频</html>", 200, 200, 1},
		{"空文件", `["https://cdn.example.com/video"]`, "", 200, 200, 1},
		{"超大文件", `["https://cdn.example.com/video"]`, string(mp4Bytes()), 200, 10, 1},
		{"过期链接", `["https://cdn.example.com/video?secret=sensitive"]`, "", 403, 200, 1},
	} {
		t.Run(tt.name, func(t *testing.T) {
			calls := 0
			c := localClient(t, func(w http.ResponseWriter, r *http.Request) {
				calls++
				w.Header().Set("Content-Type", "video/mp4")
				w.WriteHeader(tt.status)
				io.WriteString(w, tt.body)
			})
			c.maxDownload = tt.limit
			var result taskResult
			json.Unmarshal([]byte(tt.result), &result.Results)
			_, err := c.Download(context.Background(), result)
			if err == nil || calls != tt.calls || strings.Contains(err.Error(), "sensitive") {
				t.Fatalf("下载防护失败: %v (%d)", err, calls)
			}
		})
	}
	if _, err := readBounded(strings.NewReader("123456"), 5); err == nil {
		t.Fatal("未知 Content-Length 未限流")
	}
}

func TestRedirectPolicy(t *testing.T) {
	calls := 0
	c := localClient(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path == "/final" {
			if r.Header.Get("Authorization") != "" {
				t.Error("重定向泄露鉴权头")
			}
			w.Write(mp4Bytes())
			return
		}
		w.Header().Set("Location", "https://other.example.com/final")
		w.WriteHeader(http.StatusTemporaryRedirect)
	})
	if _, err := c.Submit(context.Background(), TextWorkflow, submitRequest{Prompt: "镜头"}); err == nil || calls != 1 {
		t.Fatal("带鉴权提交请求不应跟随重定向")
	}
	result := taskResult{Results: []json.RawMessage{json.RawMessage(`"https://cdn.example.com/video"`)}}
	if _, err := c.Download(context.Background(), result); err != nil || calls != 3 {
		t.Fatalf("安全的 CDN 跳转应允许: %v", err)
	}
	for _, link := range []string{"https://127.0.0.1/private", "http://other.example.com/video", "https://user:pass@other.example.com/video"} {
		req, _ := http.NewRequest("GET", link, nil)
		if mediaRedirect(req, []*http.Request{req}) == nil {
			t.Fatalf("不安全重定向未拦截: %s", link)
		}
	}
}

func TestIdentifiersAndNetworkErrorRedaction(t *testing.T) {
	c := newClient("https://api.example.com", "key")
	c.apiHTTP.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) {
		return nil, fmt.Errorf("敏感 URL https://cdn.example.com?key=secret")
	})
	if _, err := c.Poll(context.Background(), "../task"); err == nil {
		t.Fatal("允许任务路径穿越")
	}
	if _, err := c.Submit(context.Background(), "../workflow", submitRequest{}); err == nil {
		t.Fatal("允许工作流路径穿越")
	}
	if _, err := c.Poll(context.Background(), "task-1"); err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatalf("网络错误未脱敏: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := safeRequestError(ctx, errors.New("secret")); !errors.Is(err, context.Canceled) {
		t.Fatal("取消语义丢失")
	}
}
