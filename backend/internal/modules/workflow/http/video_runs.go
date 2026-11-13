package workflowhttp

import (
	"context"
	"net/http"

	"backend/internal/modules/workflow/domain"
	response "backend/internal/modules/workflow/http/publicresponse"
)

type videoRunReader interface {
	VideoRuns(context.Context, string) ([]domain.RunDTO, error)
}

func (h *Handler) videoRuns(w http.ResponseWriter, r *http.Request) {
	svc, ok := h.svc.(videoRunReader)
	if !ok {
		http.NotFound(w, r)
		return
	}
	value, err := svc.VideoRuns(r.Context(), r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, value)
}
