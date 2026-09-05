package workflow

import (
	"encoding/json"
	"net/http"

	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

const maxBodySize = 2 << 20

type handler struct {
	svc Service
}

func (h *handler) list(w http.ResponseWriter, r *http.Request) {
	items, err := h.svc.List(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, items)
}

func (h *handler) create(w http.ResponseWriter, r *http.Request) {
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

func (h *handler) get(w http.ResponseWriter, r *http.Request) {
	detail, err := h.svc.Get(r.Context(), r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, detail)
}

func (h *handler) save(w http.ResponseWriter, r *http.Request) {
	var req SaveReq
	if !h.decode(w, r, &req) {
		return
	}
	if err := h.svc.Save(r.Context(), r.PathValue("id"), req); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) remove(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.Delete(r.Context(), r.PathValue("id")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) run(w http.ResponseWriter, r *http.Request) {
	// 请求体可为空(整体运行);带 from/mode 时按指定范围重跑。
	var req RunReq
	r.Body = http.MaxBytesReader(w, r.Body, maxBodySize)
	_ = json.NewDecoder(r.Body).Decode(&req)
	runID, err := h.svc.StartRun(r.Context(), r.PathValue("id"), req.From, req.Mode)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, map[string]string{"runId": runID})
}

func (h *handler) runHistory(w http.ResponseWriter, r *http.Request) {
	list, err := h.svc.RunHistory(r.Context(), r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, list)
}

func (h *handler) upsertMemory(w http.ResponseWriter, r *http.Request) {
	var req MemoryUpsertReq
	if !h.decode(w, r, &req) {
		return
	}
	list, err := h.svc.UpsertMemory(r.Context(), r.PathValue("id"), req.Key, req.Value)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, list)
}

func (h *handler) deleteMemory(w http.ResponseWriter, r *http.Request) {
	list, err := h.svc.DeleteMemory(r.Context(), r.PathValue("id"), r.PathValue("key"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, list)
}

func (h *handler) runStatus(w http.ResponseWriter, r *http.Request) {
	dto, err := h.svc.RunStatus(r.Context(), r.PathValue("id"), r.PathValue("runId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) stopRun(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.StopRun(r.Context(), r.PathValue("id"), r.PathValue("runId")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) assist(w http.ResponseWriter, r *http.Request) {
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

func (h *handler) models(w http.ResponseWriter, r *http.Request) {
	list, err := h.svc.Models(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, list)
}

func (h *handler) createModel(w http.ResponseWriter, r *http.Request) {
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

func (h *handler) updateModel(w http.ResponseWriter, r *http.Request) {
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

func (h *handler) deleteModel(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeleteModel(r.Context(), r.PathValue("modelId")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) videoModels(w http.ResponseWriter, r *http.Request) {
	resp, err := h.svc.VideoModels(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, resp)
}

func (h *handler) createVideoModel(w http.ResponseWriter, r *http.Request) {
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

func (h *handler) updateVideoModel(w http.ResponseWriter, r *http.Request) {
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

func (h *handler) deleteVideoModel(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeleteVideoModel(r.Context(), r.PathValue("modelId")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) templates(w http.ResponseWriter, r *http.Request) {
	list, err := h.svc.Templates(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, list)
}

func (h *handler) createTemplate(w http.ResponseWriter, r *http.Request) {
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

func (h *handler) deleteTemplate(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeleteTemplate(r.Context(), r.PathValue("tplId")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) decode(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBodySize)
	if err := json.NewDecoder(r.Body).Decode(dst); err != nil {
		response.Error(w, errs.ErrBadRequestBody)
		return false
	}
	return true
}
