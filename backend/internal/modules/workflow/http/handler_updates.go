package workflowhttp

import (
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
	"net/http"
	"strconv"
)

func (h *Handler) runUpdates(w http.ResponseWriter, r *http.Request) {
	since, e1 := strconv.ParseUint(r.URL.Query().Get("since"), 10, 64)
	offset, e2 := strconv.Atoi(r.URL.Query().Get("offset"))
	if e1 != nil || e2 != nil || offset < 0 {
		response.Error(w, errs.InvalidParam(60001, "无效的运行游标"))
		return
	}
	dto, err := h.svc.RunUpdates(r.Context(), r.PathValue("id"), r.PathValue("runId"), since, offset)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}
