// Package browserhost connects the web application to a local, unprivileged
// browser supervisor. Browser credentials never appear in public API responses.
package browserhost

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"path/filepath"
	"regexp"
	"strconv"
	"time"
)

var validID = regexp.MustCompile(`^[a-f0-9]{24}$`)

func ValidID(id string) bool { return validID.MatchString(id) }

type Profile struct {
	ID           string  `json:"id"`
	State        string  `json:"state"`
	Error        string  `json:"error,omitempty"`
	ControlUntil int64   `json:"controlUntil,omitempty"`
	Session      Session `json:"session"`
}
type Session struct {
	Revision       uint64 `json:"revision"`
	Source         string `json:"source"`
	Status         string `json:"status"`
	CookieCount    int    `json:"cookieCount"`
	UpdatedAt      int64  `json:"updatedAt"`
	CheckedAt      int64  `json:"checkedAt"`
	ExpiresAt      int64  `json:"expiresAt"`
	CheckRequested bool   `json:"checkRequested"`
	NextCheckAt    int64  `json:"nextCheckAt"`
}
type Cookies struct {
	Session
	Cookies json.RawMessage `json:"cookies"`
}
type Status struct {
	Enabled   bool      `json:"enabled"`
	Ready     bool      `json:"ready"`
	MaxActive int       `json:"maxActive"`
	Profiles  []Profile `json:"profiles"`
}
type Connection struct {
	Origin   string `json:"origin"`
	Token    string `json:"token"`
	DeviceID string `json:"deviceId"`
	Scope    string `json:"scope"`
}
type Client struct {
	Socket        string
	Origin        string
	ControlOrigin string
	transport     *http.Transport
}

func New(socket, origin string, controlOrigin ...string) (*Client, error) {
	if socket == "" {
		return nil, nil
	}
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || !filepath.IsAbs(socket) {
		return nil, errors.New("browser host requires an absolute Unix socket path and an HTTPS site origin")
	}
	control := origin
	if len(controlOrigin) > 0 && controlOrigin[0] != "" {
		control = controlOrigin[0]
		u, err = url.Parse(control)
		if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
			return nil, errors.New("browser host requires an HTTPS administrator control origin")
		}
	}
	t := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{Timeout: 3 * time.Second}).DialContext(ctx, "unix", socket)
	}, ResponseHeaderTimeout: 75 * time.Second, MaxIdleConnsPerHost: 4}
	return &Client{Socket: socket, Origin: origin, ControlOrigin: control, transport: t}, nil
}

func (c *Client) Call(ctx context.Context, method, path string, in, out any) error {
	var data []byte
	var err error
	if in != nil {
		data, err = json.Marshal(in)
		if err != nil {
			return err
		}
	}
	r, err := http.NewRequestWithContext(ctx, method, "http://browser-host"+path, bytes.NewReader(data))
	if err != nil {
		return errors.New("浏览器服务请求无效")
	}
	r.Header.Set("Content-Type", "application/json")
	resp, err := (&http.Client{Transport: c.transport, Timeout: 80 * time.Second}).Do(r)
	if err != nil {
		return errors.New("云端浏览器服务暂时不可用，请稍后重试")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		var failure struct {
			Code string `json:"code"`
		}
		_ = json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&failure)
		switch failure.Code {
		case "cookie_size":
			return errors.New("单个账号 Cookie 不能超过 256 KiB")
		case "cookie_format", "cookie_duplicate_key":
			return errors.New("Cookie 格式无效，请使用 Cookie-Editor 导出的 JSON 或 Cookie 请求头；每账号最多 200 条，不可包含重复键")
		case "cookie_domain":
			return errors.New("仅接受 doubao.com 与 www.doubao.com 的 Cookie，请移除其他网站数据")
		case "cookie_duplicate":
			return errors.New("该豆包登录会话已在账号池中，请编辑已有账号，不要重复导入")
		case "cookie_conflict":
			return errors.New("Cookie 已被更新或本次请求内容已改变，请重新打开编辑窗口后保存")
		case "busy":
			return errors.New("另一个账号正在使用云端浏览器，请先关闭它的登录窗口或等待任务完成")
		case "missing":
			return errors.New("云端账号尚未初始化，请点击重新初始化")
		case "memory":
			return errors.New("服务器可用内存不足，暂时无法启动浏览器")
		case "lease":
			return errors.New("登录窗口已过期或由其他管理员打开，请关闭后重新打开")
		default:
			return errors.New("云端浏览器操作失败，请检查托管服务状态后重试")
		}
	}
	if out != nil {
		if err = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(out); err != nil {
			return errors.New("云端浏览器响应异常")
		}
	}
	return nil
}

func (c *Client) Status(ctx context.Context) (Status, error) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	var s Status
	err := c.Call(ctx, "GET", "/status", nil, &s)
	s.Enabled = true
	if s.Profiles == nil {
		s.Profiles = []Profile{}
	}
	return s, err
}

func (c *Client) Desktop(w http.ResponseWriter, r *http.Request, id string, owner int64, sessionID string) {
	p := &httputil.ReverseProxy{Transport: c.transport, Rewrite: func(pr *httputil.ProxyRequest) {
		pr.Out.URL = &url.URL{Scheme: "http", Host: "browser-host", Path: "/profiles/" + id + "/desktop"}
		pr.Out.Host = "browser-host"
		pr.Out.Header.Del("Cookie")
		pr.Out.Header.Del("Authorization")
		pr.Out.Header.Set("X-Host-Owner", strconv.FormatInt(owner, 10))
		pr.Out.Header.Set("X-Host-Session", sessionID)
	}, ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
		http.Error(w, "浏览器连接已结束", http.StatusBadGateway)
	}}
	p.ServeHTTP(w, r)
}
