package workflowhttp

import (
	response "backend/internal/modules/workflow/http/publicresponse"
	"backend/internal/pkg/errs"
	"net/http"
	"strconv"
)

func (h *Handler) runUpdates(w http.ResponseWriter, r *http.Request) {
	since, e1 := strconv.ParseUint(r.URL.Query().Get("since"), 10, 64)
	if e1 != nil {
		response.Error(w, errs.InvalidParam(60001, "无效的运行游标"))
		return
	}
	dto, err := h.svc.RunUpdates(r.Context(), r.PathValue("id"), r.PathValue("runId"), since)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}
