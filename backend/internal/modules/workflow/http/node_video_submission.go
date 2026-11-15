package workflowhttp

import (
	"context"
	"encoding/json"
	"io"
	"net/http"

	"backend/internal/modules/workflow/domain"
	response "backend/internal/modules/workflow/http/publicresponse"
	"backend/internal/pkg/errs"
)

type nodeVideoSubmissionService interface {
	SubmitNodeVideo(context.Context, string, string, domain.NodeVideoSubmissionRequest) (domain.NodeVideoSubmissionDTO, error)
	NodeVideoSubmission(context.Context, string, string, string) (domain.NodeVideoSubmissionDTO, error)
	NodeVideoResult(context.Context, string, string, string) (domain.NodeDTO, error)
}

type nodeVideoSubmissionResolver interface {
	ResolveNodeVideoSubmission(context.Context, string, string, string) (domain.NodeVideoSubmissionResolutionDTO, error)
}

func (h *Handler) resolveNodeVideoSubmission(w http.ResponseWriter, r *http.Request) {
	svc, ok := h.svc.(nodeVideoSubmissionResolver)
	if !ok {
		http.NotFound(w, r)
		return
	}
	dto, err := svc.ResolveNodeVideoSubmission(r.Context(), r.PathValue("id"), r.PathValue("nodeId"), r.PathValue("submissionId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

// 当前任务和必要上游的草稿设独立上限，不沿用整图 16MiB 请求体。
const nodeVideoSubmissionBodyLimit = 4 << 20

func (h *Handler) submitNodeVideo(w http.ResponseWriter, r *http.Request) {
	svc, ok := h.svc.(nodeVideoSubmissionService)
	if !ok {
		http.NotFound(w, r)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, nodeVideoSubmissionBodyLimit)
	var req domain.NodeVideoSubmissionRequest
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil || decoder.Decode(new(any)) != io.EOF {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	dto, err := svc.SubmitNodeVideo(r.Context(), r.PathValue("id"), r.PathValue("nodeId"), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *Handler) nodeVideoSubmission(w http.ResponseWriter, r *http.Request) {
	svc, ok := h.svc.(nodeVideoSubmissionService)
	if !ok {
		http.NotFound(w, r)
		return
	}
	dto, err := svc.NodeVideoSubmission(r.Context(), r.PathValue("id"), r.PathValue("nodeId"), r.PathValue("submissionId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *Handler) nodeVideoResult(w http.ResponseWriter, r *http.Request) {
	svc, ok := h.svc.(nodeVideoSubmissionService)
	if !ok {
		http.NotFound(w, r)
		return
	}
	dto, err := svc.NodeVideoResult(r.Context(), r.PathValue("id"), r.PathValue("nodeId"), r.URL.Query().Get("runId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}
