package workflowhttp

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"backend/internal/modules/workflow/domain"
	response "backend/internal/modules/workflow/http/publicresponse"
	"backend/internal/pkg/errs"
)

type nodeImageSubmissionService interface {
	SubmitNodeImage(context.Context, string, string, domain.NodeImageSubmissionRequest) (domain.NodeImageSubmissionDTO, error)
	NodeImageSubmission(context.Context, string, string, string) (domain.NodeImageSubmissionDTO, error)
	NodeImageStates(context.Context, string, []string) ([]domain.NodeImageStateDTO, error)
	NodeImageResult(context.Context, string, string, string) (domain.NodeImageResultDTO, error)
}

// 当前图片块和直接参考来源的草稿设独立上限，不沿用整图 16MiB 请求体。
const nodeImageSubmissionBodyLimit = 4 << 20

func (h *Handler) submitNodeImage(w http.ResponseWriter, r *http.Request) {
	svc, ok := h.svc.(nodeImageSubmissionService)
	if !ok {
		http.NotFound(w, r)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, nodeImageSubmissionBodyLimit)
	var req domain.NodeImageSubmissionRequest
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil || decoder.Decode(new(any)) != io.EOF {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	dto, err := svc.SubmitNodeImage(r.Context(), r.PathValue("id"), r.PathValue("nodeId"), req)
	if err != nil {
		response.ImageError(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *Handler) nodeImageSubmission(w http.ResponseWriter, r *http.Request) {
	svc, ok := h.svc.(nodeImageSubmissionService)
	if !ok {
		http.NotFound(w, r)
		return
	}
	dto, err := svc.NodeImageSubmission(r.Context(), r.PathValue("id"), r.PathValue("nodeId"), r.PathValue("submissionId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

// nodeImageStates 只接受明确的节点列表（≤256）；缺少或为空时不读取，也不回退整张画布。
func (h *Handler) nodeImageStates(w http.ResponseWriter, r *http.Request) {
	svc, ok := h.svc.(nodeImageSubmissionService)
	if !ok {
		http.NotFound(w, r)
		return
	}
	raw := r.URL.Query().Get("nodes")
	var parts []string
	if raw != "" {
		parts = strings.Split(raw, ",")
	}
	if len(parts) > 256 {
		response.Error(w, domain.ErrInvalidNodeSubmission)
		return
	}
	for _, id := range parts {
		if id == "" || len(id) > 128 || strings.ContainsAny(id, "/\\\x00 \t\r\n") {
			response.Error(w, domain.ErrInvalidNodeSubmission)
			return
		}
	}
	states, err := svc.NodeImageStates(r.Context(), r.PathValue("id"), parts)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, states)
}

func (h *Handler) nodeImageResult(w http.ResponseWriter, r *http.Request) {
	svc, ok := h.svc.(nodeImageSubmissionService)
	if !ok {
		http.NotFound(w, r)
		return
	}
	dto, err := svc.NodeImageResult(r.Context(), r.PathValue("id"), r.PathValue("nodeId"), r.URL.Query().Get("generationId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}
