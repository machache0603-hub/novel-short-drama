package asset

import (
	"backend/internal/pkg/response"
	"net/http"
	"strings"
)

func (h *handler) mediaManifest(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	svc, ok := h.svc.(mediaService)
	if !ok {
		response.Error(w, ErrNotFound)
		return
	}
	data, err := svc.MediaManifest(r.Context(), strings.Split(r.URL.Query().Get("ids"), ","))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, data)
}

func (h *handler) mediaIdentity(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	svc, ok := h.svc.(mediaService)
	if !ok {
		response.Error(w, ErrNotFound)
		return
	}
	data, err := svc.MediaIdentity(r.Context(), r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, data)
}
