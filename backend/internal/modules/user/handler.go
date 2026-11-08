package user

import (
	"encoding/json"
	"net/http"
	"strings"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

const maxBodySize = 64 << 10

type handler struct {
	svc          Service
	cookieSecure bool
	loginLimits  *loginLimiter
	inviteLimits *loginLimiter
}

func (h *handler) registrationOptions(w http.ResponseWriter, r *http.Request) {
	dto, err := h.svc.RegistrationOptions(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	response.OK(w, dto)
}

func (h *handler) registerWithInvite(w http.ResponseWriter, r *http.Request) {
	var req InviteRegisterReq
	if !h.decode(w, r, &req) {
		return
	}
	phone, ip := strings.TrimSpace(req.Phone), requestIP(r)
	if !h.inviteLimits.allow(phone, ip) {
		response.Error(w, ErrRegisterTooOften)
		return
	}
	resp, err := h.svc.RegisterWithInvite(r.Context(), req)
	if err != nil {
		h.inviteLimits.failure(phone, ip)
		response.Error(w, err)
		return
	}
	h.inviteLimits.success(phone, ip)
	h.setSessionCookie(w, r, resp.Token, 30*24*60*60)
	response.OK(w, resp)
}

func (h *handler) sendCode(w http.ResponseWriter, r *http.Request) {
	var req SendCodeReq
	if !h.decode(w, r, &req) {
		return
	}
	req.ClientIP = requestIP(r)
	resp, err := h.svc.SendCode(r.Context(), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, resp)
}

func (h *handler) codeChallenge(w http.ResponseWriter, r *http.Request) {
	var req SendCodeReq
	if !h.decode(w, r, &req) {
		return
	}
	req.ClientIP = requestIP(r)
	if strings.HasSuffix(r.URL.Path, "/login-challenge") {
		req.Scene = "password"
	}
	resp, err := h.svc.CodeChallenge(r.Context(), req)
	w.Header().Set("Cache-Control", "no-store")
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, resp)
}

func (h *handler) register(w http.ResponseWriter, r *http.Request) {
	var req RegisterReq
	if !h.decode(w, r, &req) {
		return
	}
	resp, err := h.svc.Register(r.Context(), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	h.setSessionCookie(w, r, resp.Token, 30*24*60*60)
	response.OK(w, resp)
}

func (h *handler) login(w http.ResponseWriter, r *http.Request) {
	var req LoginReq
	if !h.decode(w, r, &req) {
		return
	}
	if strings.HasPrefix(r.URL.Path, "/api/admin/") && req.Mode != "password" {
		response.Error(w, ErrBadCredentials)
		return
	}
	account := strings.TrimSpace(strings.ToLower(req.Account))
	ip := requestIP(r)
	if !h.loginLimits.allow(account, ip) {
		response.Error(w, ErrLoginTooOften)
		return
	}
	if req.Mode == "password" && h.loginLimits.needsChallenge(account) {
		if err := h.svc.VerifyLoginChallenge(r.Context(), SendCodeReq{ClientIP: ip, Target: account, Scene: "password", CaptchaID: req.CaptchaID, CaptchaAnswer: req.CaptchaAnswer}); err != nil {
			response.Error(w, err)
			return
		}
	}
	resp, err := h.svc.Login(r.Context(), req)
	if err != nil {
		h.loginLimits.failure(account, ip)
		response.Error(w, err)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/api/admin/") && resp.User.Role != "admin" {
		_ = h.svc.Logout(ctxutil.WithAuthToken(r.Context(), resp.Token))
		response.Error(w, ErrForbidden)
		return
	}
	h.loginLimits.success(account, ip)
	maxAge := 24 * 60 * 60
	if req.Remember {
		maxAge = 30 * 24 * 60 * 60
	}
	h.setSessionCookie(w, r, resp.Token, maxAge)
	response.OK(w, resp)
}

func (h *handler) resetPassword(w http.ResponseWriter, r *http.Request) {
	var req ResetReq
	if !h.decode(w, r, &req) {
		return
	}
	if err := h.svc.ResetPassword(r.Context(), req); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) me(w http.ResponseWriter, r *http.Request) {
	dto, err := h.svc.Me(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) logout(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.Logout(r.Context()); err != nil {
		response.Error(w, err)
		return
	}
	h.clearSessionCookie(w, r)
	response.OK(w, nil)
}

func (h *handler) setSessionCookie(w http.ResponseWriter, r *http.Request, token string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookieName(r), Value: token, Path: sessionCookiePath(r),
		MaxAge: maxAge, HttpOnly: true, Secure: sessionCookieName(r) == ctxutil.AdminSessionCookieName || h.cookieSecure || r.TLS != nil, SameSite: http.SameSiteLaxMode,
	})
	if sessionCookieName(r) == ctxutil.AdminSessionCookieName {
		clearLegacyAdminCookies(w)
	}
}

func (h *handler) clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookieName(r), Value: "", Path: sessionCookiePath(r),
		MaxAge: -1, HttpOnly: true, Secure: sessionCookieName(r) == ctxutil.AdminSessionCookieName || h.cookieSecure || r.TLS != nil, SameSite: http.SameSiteLaxMode,
	})
	if sessionCookieName(r) == ctxutil.AdminSessionCookieName {
		clearLegacyAdminCookies(w)
	}
}

func clearLegacyAdminCookies(w http.ResponseWriter) {
	for _, path := range []string{"/api/admin/", "/"} {
		http.SetCookie(w, &http.Cookie{Name: ctxutil.LegacyAdminSessionCookieName, Path: path, MaxAge: -1, HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode})
	}
}

func (h *handler) decode(w http.ResponseWriter, r *http.Request, dst any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBodySize)
	if err := json.NewDecoder(r.Body).Decode(dst); err != nil {
		response.Error(w, errs.ErrBadRequestBody)
		return false
	}
	return true
}

func sessionCookieName(r *http.Request) string {
	if strings.HasPrefix(r.URL.Path, "/api/admin/") {
		return ctxutil.AdminSessionCookieName
	}
	return ctxutil.SessionCookieName
}
func sessionCookiePath(r *http.Request) string {
	if strings.HasPrefix(r.URL.Path, "/api/admin/") {
		return "/"
	}
	return "/api/"
}
func (h *handler) adminMe(w http.ResponseWriter, r *http.Request) {
	u, ok := ctxutil.CurrentUser(r.Context())
	if !ok {
		response.Error(w, ErrUnauthorized)
		return
	}
	if u.Role != "admin" {
		response.Error(w, ErrForbidden)
		return
	}
	h.me(w, r)
}
