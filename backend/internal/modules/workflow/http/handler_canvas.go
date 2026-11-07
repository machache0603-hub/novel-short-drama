package workflowhttp

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	response "backend/internal/modules/workflow/http/publicresponse"
	baseResponse "backend/internal/pkg/response"
)

func (h *Handler) canvas(w http.ResponseWriter, r *http.Request) {
	// 每次先做用户/画布鉴权并读取最新状态，再决定能否复用本机缓存。
	w.Header().Set("Cache-Control", "private, no-cache")
	w.Header().Add("Vary", "Cookie")
	detail, err := h.svc.GetCanvas(r.Context(), r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	data, err := json.Marshal(response.Detail(detail))
	if err != nil {
		response.Error(w, err)
		return
	}
	etag := fmt.Sprintf(`"canvas-v1-%x"`, sha256.Sum256(data))
	w.Header().Set("ETag", etag)
	for _, candidate := range strings.Split(r.Header.Get("If-None-Match"), ",") {
		if strings.TrimPrefix(strings.TrimSpace(candidate), "W/") == etag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	baseResponse.OK(w, json.RawMessage(data))
}

func (h *Handler) resultDetail(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	node, err := h.svc.ResultDetail(r.Context(), r.PathValue("id"), r.PathValue("nodeId"), r.PathValue("resultId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, node)
}
