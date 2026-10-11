package admin

import (
	"bytes"
	"encoding/json"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"backend/internal/pkg/errs"
	"backend/internal/pkg/pagination"
	"backend/internal/pkg/response"
)

const maxBodySize = 32 << 10

type handler struct{ svc Service }

func (h *handler) registrationSettings(w http.ResponseWriter, r *http.Request) {
	dto, err := h.svc.RegistrationSettings(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	response.OK(w, dto)
}

func (h *handler) updateRegistrationSettings(w http.ResponseWriter, r *http.Request) {
	// 必须显式传开关，避免空请求意外关闭注册。
	var body struct {
		InviteEnabled *bool  `json:"inviteEnabled"`
		InviteCode    string `json:"inviteCode"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBodySize)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.InviteEnabled == nil {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	dto, err := h.svc.UpdateRegistrationSettings(r.Context(), UpdateRegistrationSettingsReq{
		InviteEnabled: *body.InviteEnabled, InviteCode: body.InviteCode,
	})
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) stats(w http.ResponseWriter, r *http.Request) {
	dto, err := h.svc.Stats(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) trend(w http.ResponseWriter, r *http.Request) {
	days := 0
	if raw := r.URL.Query().Get("days"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil {
			response.Error(w, ErrInvalidDays)
			return
		}
		days = n
	}
	dto, err := h.svc.Trend(r.Context(), days)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) users(w http.ResponseWriter, r *http.Request) {
	p := pagination.Parse(r)
	q := r.URL.Query()
	dto, err := h.svc.ListUsers(r.Context(), q.Get("q"), q.Get("role"), q.Get("status"), p.Page, p.PageSize)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) updateUser(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		response.Error(w, ErrInvalidUser)
		return
	}
	var req UpdateUserReq
	r.Body = http.MaxBytesReader(w, r.Body, maxBodySize)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		response.Error(w, errs.ErrBadRequestBody)
		return
	}
	if err := h.svc.UpdateUser(r.Context(), id, req); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) userContent(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		response.Error(w, ErrInvalidUser)
		return
	}
	dto, err := h.svc.UserContent(r.Context(), id)
	if err != nil {
		response.Error(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	response.OK(w, dto)
}

func (h *handler) userAsset(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		response.Error(w, ErrInvalidUser)
		return
	}
	file, err := h.svc.UserAsset(r.Context(), id, r.PathValue("assetId"))
	if err != nil {
		response.Error(w, err)
		return
	}
	mimeType := strings.TrimSpace(file.Mime)
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	if strings.Contains(strings.ToLower(mimeType), "html") || strings.Contains(strings.ToLower(mimeType), "svg") || strings.Contains(strings.ToLower(mimeType), "xml") || strings.Contains(strings.ToLower(mimeType), "javascript") {
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": file.Name}))
	}
	mod, _ := time.Parse(time.RFC3339, file.UpdatedAt)
	http.ServeContent(w, r, file.Name, mod, bytes.NewReader(file.Data))
}
