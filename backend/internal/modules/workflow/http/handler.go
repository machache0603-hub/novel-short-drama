package workflowhttp

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"

	response "backend/internal/modules/workflow/http/publicresponse"
	"backend/internal/pkg/errs"
)

const maxBodySize = 16 << 20 // 大画布包含长提示词；仍保留有界请求体，防止无限分配。

type Handler struct {
	svc Service
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.List(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, items)
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	var req CreateReq
	if !h.decode(w, r, &req) {
		return
	}
	detail, err := h.svc.Create(r.Context(), req.Name)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, detail)
}

func (h *Handler) get(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("preview") == "1" {
		detail, err := h.svc.GetPreview(r.Context(), r.PathValue("id"))
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, detail)
		return
	}
	detail, err := h.svc.Get(r.Context(), r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, detail)
}

func (h *Handler) save(w http.ResponseWriter, r *http.Request) {
	var req SaveReq
	if !h.decode(w, r, &req) {
		return
	}
	result, err := h.svc.SaveCanvas(r.Context(), r.PathValue("id"), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, result)
}

func (h *Handler) run(w http.ResponseWriter, r *http.Request) {
	// 必须指定起始任务；空请求不再触发整张画布运行。
	var req RunReq
	r.Body = http.MaxBytesReader(w, r.Body, maxBodySize)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	if decoder.Decode(new(any)) != io.EOF || (req.Mode != "" && req.Mode != "single" && req.Mode != "downstream") || strings.TrimSpace(req.From) == "" {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	runID, err := h.svc.StartRun(r.Context(), r.PathValue("id"), req.From, req.Mode)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, map[string]string{"runId": runID})
}

func (h *Handler) runHistory(w http.ResponseWriter, r *http.Request) {
	list, err := h.svc.RunSummaries(r.Context(), r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, list)
}

func (h *Handler) runStatus(w http.ResponseWriter, r *http.Request) {
	dto, err := h.svc.RunStatus(r.Context(), r.PathValue("id"), r.PathValue("runId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *Handler) stopRun(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.StopRun(r.Context(), r.PathValue("id"), r.PathValue("runId")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *Handler) retryBrowserVideo(w http.ResponseWriter, r *http.Request) {
	runID, err := h.svc.RetryBrowserVideo(r.Context(), r.PathValue("id"), r.PathValue("runId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, map[string]string{"runId": runID})
}

func (h *Handler) assist(w http.ResponseWriter, r *http.Request) {
	var req AssistReq
	if !h.decode(w, r, &req) {
		return
	}
	resp, err := h.svc.Assist(r.Context(), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, resp)
}

func (h *Handler) models(w http.ResponseWriter, r *http.Request) {
	list, err := h.svc.Models(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, list)
}

func (h *Handler) createModel(w http.ResponseWriter, r *http.Request) {
	var req UserModelReq
	if !h.decode(w, r, &req) {
		return
	}
	dto, err := h.svc.CreateModel(r.Context(), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *Handler) updateModel(w http.ResponseWriter, r *http.Request) {
	var req UserModelReq
	if !h.decode(w, r, &req) {
		return
	}
	dto, err := h.svc.UpdateModel(r.Context(), r.PathValue("modelId"), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *Handler) deleteModel(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeleteModel(r.Context(), r.PathValue("modelId")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *Handler) videoModels(w http.ResponseWriter, r *http.Request) {
	resp, err := h.svc.VideoModels(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, resp)
}

func (h *Handler) createVideoModel(w http.ResponseWriter, r *http.Request) {
	var req UserVideoModelReq
	if !h.decode(w, r, &req) {
		return
	}
	dto, err := h.svc.CreateVideoModel(r.Context(), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *Handler) updateVideoModel(w http.ResponseWriter, r *http.Request) {
	var req UserVideoModelReq
	if !h.decode(w, r, &req) {
		return
	}
	dto, err := h.svc.UpdateVideoModel(r.Context(), r.PathValue("modelId"), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *Handler) deleteVideoModel(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeleteVideoModel(r.Context(), r.PathValue("modelId")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *Handler) templates(w http.ResponseWriter, r *http.Request) {
	list, err := h.svc.Templates(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, list)
}

func (h *Handler) createTemplate(w http.ResponseWriter, r *http.Request) {
	var req TemplateReq
	if !h.decode(w, r, &req) {
		return
	}
	dto, err := h.svc.CreateTemplate(r.Context(), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *Handler) deleteTemplate(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeleteTemplate(r.Context(), r.PathValue("tplId")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *Handler) decode(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBodySize)
	if err := json.NewDecoder(r.Body).Decode(dst); err != nil {
		response.Error(w, errs.ErrBadRequestBody)
		return false
	}
	return true
}
