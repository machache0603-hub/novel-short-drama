package mailsettings

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
	"encoding/json"
	"io"
	"net/http"
)

func authorized(w http.ResponseWriter, r *http.Request) bool {
	u, ok := ctxutil.CurrentUser(r.Context())
	if !ok || u.Role != "admin" {
		response.Error(w, errs.Forbidden(130003, "仅管理员可管理邮件配置"))
		return false
	}
	w.Header().Set("Cache-Control", "no-store")
	return true
}
func (m *Module) get(w http.ResponseWriter, r *http.Request) {
	if !authorized(w, r) {
		return
	}
	response.OK(w, m.svc.dto())
}
func (m *Module) put(w http.ResponseWriter, r *http.Request) {
	if !authorized(w, r) {
		return
	}
	var req Update
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	d.DisallowUnknownFields()
	if err := d.Decode(&req); err != nil {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	if err := d.Decode(new(any)); err != io.EOF {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	if err := m.svc.update(req); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, m.svc.dto())
}
