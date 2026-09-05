package workspace

import (
	"encoding/json"
	"net/http"

	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

// maxBodySize 请求体上限,略大于单文件编辑上限。
const maxBodySize = 4 << 20

type handler struct {
	svc Service
}

func (h *handler) tree(w http.ResponseWriter, r *http.Request) {
	nodes, err := h.svc.Tree(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nodes)
}

func (h *handler) readFile(w http.ResponseWriter, r *http.Request) {
	dto, err := h.svc.ReadFile(r.Context(), r.URL.Query().Get("path"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) saveFile(w http.ResponseWriter, r *http.Request) {
	var req SaveFileReq
	if !h.decode(w, r, &req) {
		return
	}
	if err := h.svc.SaveFile(r.Context(), req.Path, req.Content); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) create(w http.ResponseWriter, r *http.Request) {
	var req CreateReq
	if !h.decode(w, r, &req) {
		return
	}
	if err := h.svc.Create(r.Context(), req.Path, req.IsDir); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) rename(w http.ResponseWriter, r *http.Request) {
	var req RenameReq
	if !h.decode(w, r, &req) {
		return
	}
	if err := h.svc.Rename(r.Context(), req.From, req.To); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) remove(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.Delete(r.Context(), r.URL.Query().Get("path")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) search(w http.ResponseWriter, r *http.Request) {
	results, err := h.svc.Search(r.Context(), r.URL.Query().Get("q"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, results)
}

func (h *handler) decode(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBodySize)
	if err := json.NewDecoder(r.Body).Decode(dst); err != nil {
		response.Error(w, errs.ErrBadRequestBody)
		return false
	}
	return true
}
