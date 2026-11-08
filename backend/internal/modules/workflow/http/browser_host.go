package workflowhttp

import (
	"context"
	"net/http"
	"regexp"
	"strings"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/browserhost"
	"backend/internal/pkg/response"
)

type browserHostService interface {
	BrowserHostStatus(context.Context) (browserhost.Status, error)
	CreateHostedAccount(context.Context, domain.HostedAccountRequest) (domain.HostedAccountResult, error)
	HostedAccountAction(context.Context, string, string, domain.HostedControl) (domain.HostedControl, error)
	BrowserHostDesktop(context.Context, string) (*browserhost.Client, int64, error)
}

var hostSessionPattern = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)

func (h *Handler) RegisterBrowserHostAdminRoutes(mux *http.ServeMux) {
	s, ok := h.svc.(browserHostService)
	if !ok {
		return
	}
	reply := func(w http.ResponseWriter, v any, e error) {
		w.Header().Set("Cache-Control", "no-store")
		if e != nil {
			response.Error(w, e)
		} else {
			response.OK(w, v)
		}
	}
	mux.HandleFunc("GET /api/admin/browser-video-pool/host", func(w http.ResponseWriter, r *http.Request) { v, e := s.BrowserHostStatus(r.Context()); reply(w, v, e) })
	mux.HandleFunc("POST /api/admin/browser-video-pool/host/accounts", func(w http.ResponseWriter, r *http.Request) {
		var req domain.HostedAccountRequest
		if !decodeBrowser(w, r, &req) {
			return
		}
		v, e := s.CreateHostedAccount(r.Context(), req)
		reply(w, v, e)
	})
	mux.HandleFunc("POST /api/admin/browser-video-pool/host/accounts/{deviceId}/{action}", func(w http.ResponseWriter, r *http.Request) {
		var req domain.HostedControl
		if r.ContentLength != 0 && !decodeBrowser(w, r, &req) {
			return
		}
		v, e := s.HostedAccountAction(r.Context(), r.PathValue("deviceId"), r.PathValue("action"), req)
		reply(w, v, e)
	})
	mux.HandleFunc("GET /api/admin/browser-video-pool/host/accounts/{deviceId}/desktop", func(w http.ResponseWriter, r *http.Request) {
		c, owner, err := s.BrowserHostDesktop(r.Context(), r.PathValue("deviceId"))
		if err != nil {
			reply(w, nil, err)
			return
		}
		if r.Header.Get("Origin") != c.Origin {
			http.Error(w, "来源不受信任", http.StatusForbidden)
			return
		}
		if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
			http.Error(w, "需要浏览器连接", http.StatusUpgradeRequired)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		var sessionID string
		for _, p := range strings.Split(r.Header.Get("Sec-WebSocket-Protocol"), ",") {
			if value, ok := strings.CutPrefix(strings.TrimSpace(p), "mojian."); ok && hostSessionPattern.MatchString(value) {
				sessionID = value
			}
		}
		if sessionID == "" {
			http.Error(w, "管理会话无效", http.StatusForbidden)
			return
		}
		c.Desktop(w, r, r.PathValue("deviceId"), owner, sessionID)
	})
}
