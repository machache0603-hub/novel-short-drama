package wallet

import (
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
	"encoding/json"
	"io"
	"net/http"
)

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		response.Error(w, errs.ErrBadRequestBody)
		return false
	}
	if d.Decode(new(any)) != io.EOF {
		response.Error(w, errs.ErrBadRequestBody)
		return false
	}
	return true
}
func (m *Module) codes(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	out, err := m.svc.listCodes(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, out)
}
func (m *Module) createCodes(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var req CreateCodesReq
	if !decode(w, r, &req) {
		return
	}
	out, err := m.svc.createCodes(r.Context(), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, out)
}
func (m *Module) disableCode(w http.ResponseWriter, r *http.Request) {
	if err := m.svc.disableCode(r.Context(), r.PathValue("codeID")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}
func (m *Module) redeem(w http.ResponseWriter, r *http.Request) {
	id, ok := target(w, r)
	if !ok {
		return
	}
	var req struct {
		Code string `json:"code"`
	}
	if !decode(w, r, &req) {
		return
	}
	if err := m.svc.limiter.check(id); err != nil {
		response.Error(w, err)
		return
	}
	out, err := m.svc.redeem(r.Context(), id, req.Code)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, out)
}
