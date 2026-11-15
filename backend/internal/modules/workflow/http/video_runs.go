package workflowhttp

import (
	"context"
	"net/http"
	"strings"

	"backend/internal/modules/workflow/domain"
	response "backend/internal/modules/workflow/http/publicresponse"
)

type videoRunReader interface {
	VideoRuns(context.Context, string) ([]domain.RunDTO, error)
}

type nodeVideoRunReader interface {
	NodeVideoRuns(context.Context, string, []string) ([]domain.RunDTO, error)
}

func (h *Handler) videoRuns(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Has("nodes") {
		raw := r.URL.Query().Get("nodes")
		parts := strings.Split(raw, ",")
		if raw == "" {
			parts = nil
		}
		if len(parts) > 256 {
			response.Error(w, domain.ErrInvalidNodeSubmission)
			return
		}
		ids, seen := []string{}, map[string]bool{}
		for _, id := range parts {
			if id == "" || len(id) > 128 || strings.ContainsAny(id, "/\\\x00 \t\r\n") {
				response.Error(w, domain.ErrInvalidNodeSubmission)
				return
			}
			if !seen[id] {
				ids = append(ids, id)
				seen[id] = true
			}
		}
		svc, ok := h.svc.(nodeVideoRunReader)
		if !ok {
			http.NotFound(w, r)
			return
		}
		value, err := svc.NodeVideoRuns(r.Context(), r.PathValue("id"), ids)
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, value)
		return
	}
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
