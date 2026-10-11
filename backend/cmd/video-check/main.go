// video-check 只读检查平台视频网络，不携带密钥、不提交生成任务。
package main

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"backend/internal/config"
	"backend/internal/pkg/netguard"
)

func main() {
	cfg := config.Load()
	resolver, err := netguard.NewHTTPSResolver(cfg.VideoDNSOverHTTPS)
	if err != nil {
		slog.Error(err.Error())
		os.Exit(1)
	}
	client := netguard.NewPublicHTTPClient(30*time.Second, resolver)
	defer client.CloseIdleConnections()
	checked := false
	for _, p := range cfg.VideoPlatforms {
		if !strings.EqualFold(p.Protocol, "autodl-minimax-h3") {
			continue
		}
		base := strings.TrimSuffix(strings.TrimRight(p.Base, "/"), "/api/v1")
		if _, err := netguard.PublicHTTPSURL(base); err != nil {
			slog.Error("视频接口地址校验失败")
			os.Exit(1)
		}
		for _, model := range p.Models {
			checked = true
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/api/v1/comfyui/workflows/"+url.PathEscape(model), nil)
			if err != nil {
				cancel()
				slog.Error("无法创建工作流查询请求")
				os.Exit(1)
			}
			resp, err := client.Do(req)
			if err != nil {
				cancel()
				slog.Error("视频网络检查失败，请检查 HTTPS DNS、TLS 及网络连接")
				os.Exit(1)
			}
			body, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
			resp.Body.Close()
			cancel()
			var result struct {
				Code string
				Data struct{ UUID string }
			}
			if readErr != nil || resp.StatusCode != http.StatusOK || json.Unmarshal(body, &result) != nil || result.Code != "Success" || result.Data.UUID != model {
				slog.Error("视频工作流检查失败", "httpStatus", resp.StatusCode)
				os.Exit(1)
			}
			slog.Info("视频网络与工作流检查通过，未验证 Token 或余额，未提交生成任务", "httpStatus", resp.StatusCode)
		}
	}
	if !checked {
		slog.Error("未配置 AutoDL H3 平台视频模型")
		os.Exit(1)
	}
}
