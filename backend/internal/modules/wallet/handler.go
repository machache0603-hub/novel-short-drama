package wallet

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
)

func target(w http.ResponseWriter, r *http.Request) (int64, bool) {
	u, ok := ctxutil.CurrentUser(r.Context())
	if !ok {
		response.Error(w, errs.Unauthorized(140005, "请先登录"))
		return 0, false
	}
	w.Header().Set("Cache-Control", "no-store")
	if r.PathValue("id") == "" {
		return u.ID, true
	}
	if u.Role != "admin" {
		response.Error(w, errs.Forbidden(140004, "无权限操作余额"))
		return 0, false
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		response.Error(w, errs.ErrBadRequestBody)
		return 0, false
	}
	return id, true
}
func (m *Module) get(w http.ResponseWriter, r *http.Request) {
	id, ok := target(w, r)
	if !ok {
		return
	}
	dto, err := m.svc.get(r.Context(), id)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}
func (m *Module) adjust(w http.ResponseWriter, r *http.Request) {
	id, ok := target(w, r)
	if !ok {
		return
	}
	var body AdjustReq
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	d.DisallowUnknownFields()
	if err := d.Decode(&body); err != nil {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	if err := d.Decode(new(any)); err != io.EOF {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	dto, err := m.svc.adjust(r.Context(), id, body)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}
