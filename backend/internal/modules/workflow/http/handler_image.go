package workflowhttp

import (
	response "backend/internal/modules/workflow/http/publicresponse"
	"net/http"
)

func (h *Handler) imageModels(w http.ResponseWriter, r *http.Request) {
	result, err := h.svc.ImageModels(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, result)
}
func (h *Handler) generateImage(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.GenerateImage(r.Context(), r.PathValue("id"), r.PathValue("nodeId")); err != nil {
		response.ImageError(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *Handler) imageGeneration(w http.ResponseWriter, r *http.Request) {
	n, err := h.svc.ImageGeneration(r.Context(), r.PathValue("id"), r.PathValue("nodeId"))
	if err != nil {
		response.ImageError(w, err)
		return
	}
	response.OK(w, n)
}

func (h *Handler) pauseImageGeneration(w http.ResponseWriter, r *http.Request) {
	var req struct {
		GenerationID string `json:"generationId"`
	}
	if !h.decode(w, r, &req) {
		return
	}
	n, err := h.svc.PauseImageGeneration(r.Context(), r.PathValue("id"), r.PathValue("nodeId"), req.GenerationID)
	if err != nil {
		response.ImageError(w, err)
		return
	}
	response.OK(w, n)
}

func (h *Handler) resumeImageGeneration(w http.ResponseWriter, r *http.Request) {
	var req struct {
		GenerationID string `json:"generationId"`
	}
	if !h.decode(w, r, &req) {
		return
	}
	n, err := h.svc.ResumeImageGeneration(r.Context(), r.PathValue("id"), r.PathValue("nodeId"), req.GenerationID)
	if err != nil {
		response.ImageError(w, err)
		return
	}
	response.OK(w, n)
}
