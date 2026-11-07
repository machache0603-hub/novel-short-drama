package workflowhttp

import (
	"context"
	"net/http"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/response"
)

type browserPoolService interface {
	BrowserPool(context.Context) (domain.BrowserPoolDTO, error)
	SaveBrowserPool(context.Context, domain.BrowserPoolSettings) (domain.BrowserPoolDTO, error)
	BrowserPoolPairing(context.Context) (domain.BrowserVideoPairing, error)
	SaveBrowserPoolAccount(context.Context, string, domain.BrowserPoolAccountUpdate) (domain.BrowserPoolDTO, error)
	BrowserPoolAccountAction(context.Context, string, string) (domain.BrowserPoolDTO, error)
}

func (h *Handler) RegisterBrowserPoolAdminRoutes(mux *http.ServeMux) {
	svc, ok := h.svc.(browserPoolService)
	if !ok {
		return
	}
	reply := func(w http.ResponseWriter, result any, err error) {
		w.Header().Set("Cache-Control", "no-store")
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, result)
	}
	mux.HandleFunc("GET /api/admin/browser-video-pool", func(w http.ResponseWriter, r *http.Request) { v, e := svc.BrowserPool(r.Context()); reply(w, v, e) })
	mux.HandleFunc("PUT /api/admin/browser-video-pool", func(w http.ResponseWriter, r *http.Request) {
		var req domain.BrowserPoolSettings
		if !decodeBrowser(w, r, &req) {
			return
		}
		v, e := svc.SaveBrowserPool(r.Context(), req)
		reply(w, v, e)
	})
	mux.HandleFunc("POST /api/admin/browser-video-pool/pairing", func(w http.ResponseWriter, r *http.Request) {
		v, e := svc.BrowserPoolPairing(r.Context())
		reply(w, v, e)
	})
	mux.HandleFunc("PUT /api/admin/browser-video-pool/accounts/{deviceId}", func(w http.ResponseWriter, r *http.Request) {
		var req domain.BrowserPoolAccountUpdate
		if !decodeBrowser(w, r, &req) {
			return
		}
		v, e := svc.SaveBrowserPoolAccount(r.Context(), r.PathValue("deviceId"), req)
		reply(w, v, e)
	})
	mux.HandleFunc("POST /api/admin/browser-video-pool/accounts/{deviceId}/resume", func(w http.ResponseWriter, r *http.Request) {
		v, e := svc.BrowserPoolAccountAction(r.Context(), r.PathValue("deviceId"), "resume")
		reply(w, v, e)
	})
	mux.HandleFunc("DELETE /api/admin/browser-video-pool/accounts/{deviceId}", func(w http.ResponseWriter, r *http.Request) {
		v, e := svc.BrowserPoolAccountAction(r.Context(), r.PathValue("deviceId"), "remove")
		reply(w, v, e)
	})
}
