package workflowhttp

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/browserhost"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

type browserHostService interface {
	BrowserHostStatus(context.Context) (browserhost.Status, error)
	CreateHostedAccount(context.Context, domain.HostedAccountRequest) (domain.HostedAccountResult, error)
	HostedAccountAction(context.Context, string, string, domain.HostedControl) (domain.HostedControl, error)
	BrowserHostDesktop(context.Context, string) (*browserhost.Client, int64, error)
}
type browserHostCookieService interface {
	ImportHostedCookies(context.Context, domain.HostedCookieImports) ([]domain.HostedCookieResult, error)
	ReadHostedCookies(context.Context, string) (browserhost.Cookies, error)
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
	if cookies, ok := h.svc.(browserHostCookieService); ok {
		mux.HandleFunc("POST /api/admin/browser-video-pool/host/cookies/import", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			r.Body = http.MaxBytesReader(w, r.Body, 2*1024*1024)
			decoder := json.NewDecoder(r.Body)
			decoder.DisallowUnknownFields()
			var req domain.HostedCookieImports
			if decoder.Decode(&req) != nil || decoder.Decode(new(any)) != io.EOF {
				response.Error(w, errs.ErrBadRequestBody)
				return
			}
			v, e := cookies.ImportHostedCookies(r.Context(), req)
			reply(w, v, e)
		})
		mux.HandleFunc("GET /api/admin/browser-video-pool/host/accounts/{deviceId}/cookies", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Pragma", "no-cache")
			v, e := cookies.ReadHostedCookies(r.Context(), r.PathValue("deviceId"))
			reply(w, v, e)
		})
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
		controlOrigin := c.ControlOrigin
		if controlOrigin == "" {
			controlOrigin = c.Origin
		}
		if r.Header.Get("Origin") != controlOrigin {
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
