package admin

import (
	"backend/internal/pkg/response"
	"net/http"
)

func (h *handler) systemMonitor(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	snapshot, err := h.svc.SystemMonitor(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, snapshot)
}
