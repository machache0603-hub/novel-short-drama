package workflowhttp

import (
	response "backend/internal/modules/workflow/http/publicresponse"
	"net/http"
)

func (h *Handler) trashedWorkflows(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.TrashedWorkflows(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, items)
}
func (h *Handler) trashWorkflow(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.TrashWorkflow(r.Context(), r.PathValue("id")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}
func (h *Handler) restoreWorkflow(w http.ResponseWriter, r *http.Request) {
	item, err := h.svc.RestoreWorkflow(r.Context(), r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, item)
}
