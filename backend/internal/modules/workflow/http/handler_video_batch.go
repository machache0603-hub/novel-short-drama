package workflowhttp

import (
	"backend/internal/modules/workflow/domain"
	response "backend/internal/modules/workflow/http/publicresponse"
	"net/http"
)

func (h *Handler) videoBatch(w http.ResponseWriter, r *http.Request) {
	batch, err := h.svc.VideoBatch(r.Context(), r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, batch)
}
func (h *Handler) submitVideoBatch(w http.ResponseWriter, r *http.Request) {
	var req domain.VideoBatchRequest
	if !h.decode(w, r, &req) {
		return
	}
	batch, err := h.svc.SubmitVideoBatch(r.Context(), r.PathValue("id"), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, batch)
}
func (h *Handler) controlVideoBatch(w http.ResponseWriter, r *http.Request) {
	var req domain.VideoBatchAction
	if !h.decode(w, r, &req) {
		return
	}
	batch, err := h.svc.ControlVideoBatch(r.Context(), r.PathValue("id"), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, batch)
}
