package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
)

func (m *Module) registerUserConcurrencyAdminRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/admin/workflow-concurrency/users", func(w http.ResponseWriter, r *http.Request) {
		if err := concurrencyAdmin(r.Context()); err != nil {
			response.Error(w, err)
			return
		}
		parts := strings.Split(r.URL.Query().Get("ids"), ",")
		if len(parts) > 100 {
			response.Error(w, errs.ErrBadRequestBody)
			return
		}
		ids := make([]int64, 0, len(parts))
		seen := map[int64]bool{}
		for _, part := range parts {
			id, err := strconv.ParseInt(part, 10, 64)
			if err != nil || id <= 0 {
				response.Error(w, errs.ErrBadRequestBody)
				return
			}
			if !seen[id] {
				ids = append(ids, id)
				seen[id] = true
			}
		}
		values, err := m.svc.UserConcurrencySettings(r.Context(), ids)
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, values)
	})
	mux.HandleFunc("PUT /api/admin/workflow-concurrency/users/{userID}", func(w http.ResponseWriter, r *http.Request) {
		if err := concurrencyAdmin(r.Context()); err != nil {
			response.Error(w, err)
			return
		}
		id, err := strconv.ParseInt(r.PathValue("userID"), 10, 64)
		if err != nil || id <= 0 {
			response.Error(w, errs.ErrBadRequestBody)
			return
		}
		var req struct {
			Limit    *int   `json:"limit"`
			Revision *int64 `json:"revision"`
		}
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&req) != nil || decoder.Decode(new(any)) != io.EOF || req.Limit == nil || req.Revision == nil {
			response.Error(w, errs.ErrBadRequestBody)
			return
		}
		value, err := m.svc.UpdateUserConcurrency(r.Context(), id, domain.UserConcurrencyOverride{Limit: *req.Limit, Revision: *req.Revision})
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, value)
	})
}
