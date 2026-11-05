package workflowhttp

import (
	response "backend/internal/modules/workflow/http/publicresponse"
	"backend/internal/pkg/errs"
	"net/http"
)

func (h *Handler) runPreview(w http.ResponseWriter, r *http.Request) {
	dto, err := h.svc.RunPreview(r.Context(), r.PathValue("id"), r.PathValue("runId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *Handler) runOutputs(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Nodes []string `json:"nodes"`
	}
	if !h.decode(w, r, &req) {
		return
	}
	if len(req.Nodes) > 2000 {
		response.Error(w, errs.InvalidParam(60001, "单次最多读取 2000 个节点输出"))
		return
	}
	dto, err := h.svc.RunOutputs(r.Context(), r.PathValue("id"), r.PathValue("runId"), req.Nodes)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}
