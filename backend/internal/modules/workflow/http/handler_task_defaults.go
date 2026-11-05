package workflowhttp

import (
	"backend/internal/modules/workflow/domain"
	response "backend/internal/modules/workflow/http/publicresponse"
	"encoding/json"
	"io"
	"net/http"
)

func (h *Handler) taskDefaults(w http.ResponseWriter, r *http.Request) {
	result, err := h.svc.TaskDefaults(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	response.OK(w, result)
}

func (h *Handler) saveTaskDefaults(w http.ResponseWriter, r *http.Request) {
	var next domain.TaskDefaultsDTO
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20))
	d.DisallowUnknownFields()
	if err := d.Decode(&next); err != nil {
		response.Error(w, domain.ErrInvalidTaskDefaults)
		return
	}
	if d.Decode(&struct{}{}) != io.EOF {
		response.Error(w, domain.ErrInvalidTaskDefaults)
		return
	}
	result, err := h.svc.SaveTaskDefaults(r.Context(), next)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, result)
}
