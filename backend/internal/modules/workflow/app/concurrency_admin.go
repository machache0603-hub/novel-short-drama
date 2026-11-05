package app

import (
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
	"encoding/json"
	"io"
	"net/http"
)

func (m *Module) registerConcurrencyAdminRoutes(mux *http.ServeMux) {
	m.registerUserConcurrencyAdminRoutes(mux)
	mux.HandleFunc("GET /api/admin/workflow-concurrency", func(w http.ResponseWriter, r *http.Request) {
		value, err := m.svc.ConcurrencySettings(r.Context())
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, value)
	})
	mux.HandleFunc("PUT /api/admin/workflow-concurrency", func(w http.ResponseWriter, r *http.Request) {
		if err := concurrencyAdmin(r.Context()); err != nil {
			response.Error(w, err)
			return
		}
		var req ConcurrencySettingsDTO
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&req) != nil || decoder.Decode(new(any)) != io.EOF {
			response.Error(w, errs.ErrBadRequestBody)
			return
		}
		value, err := m.svc.UpdateConcurrencySettings(r.Context(), req)
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, value)
	})
}
