package admin

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

type viewSession struct {
	adminID, userID       int64
	parentHash            string
	grantHash, cookieHash [32]byte
	exchanged             bool
	expires               time.Time
}
type viewSessions struct {
	mu         sync.Mutex
	items      map[string]viewSession
	validate   func(context.Context, string) (ctxutil.User, error)
	resolve    UserViewResolver
	downstream http.Handler
	origin     string
	secure     bool
}

// The user application receives only an expiring read-only capability, never an
// admin cookie/token. Each read revalidates the parent admin session and target.
func RegisterViewSessions(public, protected *http.ServeMux, downstream http.Handler, resolve UserViewResolver, validate func(context.Context, string) (ctxutil.User, error), origin string, secure bool) {
	s := &viewSessions{items: map[string]viewSession{}, validate: validate, resolve: resolve, downstream: downstream, origin: origin, secure: secure}
	protected.HandleFunc("POST /api/admin/users/{id}/view-session", s.create)
	protected.HandleFunc("DELETE /api/admin/view-sessions/{session}", s.revoke)
	public.HandleFunc("POST /api/user-view/{session}/session", s.exchange)
	public.HandleFunc("/api/user-view/{session}/data/{rest...}", s.serve)
}

func randomViewToken() (string, error) {
	var b [32]byte
	_, err := rand.Read(b[:])
	return hex.EncodeToString(b[:]), err
}
func (s *viewSessions) create(w http.ResponseWriter, r *http.Request) {
	u, ok := ctxutil.CurrentUser(r.Context())
	if !ok || u.Role != "admin" || ctxutil.AuthToken(r.Context()) == "" {
		response.Error(w, errs.Unauthorized(10004, "请重新登录管理后台"))
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 || s.resolve(r.Context(), id) != nil {
		http.NotFound(w, r)
		return
	}
	key, err := randomViewToken()
	if err != nil {
		response.Error(w, errs.ErrInternal)
		return
	}
	token, err := randomViewToken()
	if err != nil {
		response.Error(w, errs.ErrInternal)
		return
	}
	parent := sha256.Sum256([]byte(ctxutil.AuthToken(r.Context())))
	s.mu.Lock()
	count := 0
	for k, v := range s.items {
		if !time.Now().Before(v.expires) {
			delete(s.items, k)
		} else if v.adminID == u.ID {
			count++
		}
	}
	if count >= 16 || len(s.items) >= 2048 {
		s.mu.Unlock()
		response.Error(w, errs.TooManyRequests(10007, "打开的查看窗口过多，请先关闭其他窗口"))
		return
	}
	s.items[key] = viewSession{adminID: u.ID, userID: id, parentHash: hex.EncodeToString(parent[:]), grantHash: sha256.Sum256([]byte(token)), expires: time.Now().Add(30 * time.Minute)}
	s.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	response.OK(w, map[string]string{"id": key, "url": s.origin + "/?adminView=" + strconv.FormatInt(id, 10) + "&viewSession=" + key + "#viewGrant=" + url.QueryEscape(token)})
}

func (s *viewSessions) valid(ctx context.Context, v viewSession) bool {
	if !time.Now().Before(v.expires) {
		return false
	}
	u, err := s.validate(ctx, v.parentHash)
	return err == nil && u.ID == v.adminID && u.Role == "admin" && s.resolve(ctx, v.userID) == nil
}
func (s *viewSessions) exchange(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Header.Get("Origin") != s.origin {
		response.Error(w, errs.Forbidden(10003, "查看会话来源不正确"))
		return
	}
	var input struct {
		Token string `json:"token"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&input) != nil || len(input.Token) != 64 {
		http.NotFound(w, r)
		return
	}
	key := r.PathValue("session")
	s.mu.Lock()
	v, ok := s.items[key]
	s.mu.Unlock()
	digest := sha256.Sum256([]byte(input.Token))
	if !ok || v.exchanged || subtle.ConstantTimeCompare(digest[:], v.grantHash[:]) != 1 || !s.valid(r.Context(), v) {
		http.NotFound(w, r)
		return
	}
	token, err := randomViewToken()
	if err != nil {
		response.Error(w, errs.ErrInternal)
		return
	}
	s.mu.Lock()
	current, ok := s.items[key]
	if !ok || current.exchanged {
		s.mu.Unlock()
		http.NotFound(w, r)
		return
	}
	current.exchanged = true
	current.grantHash = [32]byte{}
	current.cookieHash = sha256.Sum256([]byte(token))
	s.items[key] = current
	s.mu.Unlock()
	http.SetCookie(w, &http.Cookie{Name: "qzt_readonly_view", Value: token, Path: "/api/user-view/" + key + "/", HttpOnly: true, Secure: s.secure, SameSite: http.SameSiteStrictMode, MaxAge: 1800})
	response.OK(w, map[string]bool{"ready": true})
}

func (s *viewSessions) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	key := r.PathValue("session")
	s.mu.Lock()
	v, ok := s.items[key]
	s.mu.Unlock()
	cookie, err := r.Cookie("qzt_readonly_view")
	if err != nil || !ok || !v.exchanged {
		response.Error(w, errs.Unauthorized(10004, "查看会话已失效，请重新打开"))
		return
	}
	digest := sha256.Sum256([]byte(cookie.Value))
	if subtle.ConstantTimeCompare(digest[:], v.cookieHash[:]) != 1 || !s.valid(r.Context(), v) {
		response.Error(w, errs.Unauthorized(10004, "查看会话已失效，请重新打开"))
		return
	}
	target, ok := cleanViewPath(r.PathValue("rest"))
	if !ok || !allowedViewRequest(r.Method, target) {
		response.Error(w, errs.Forbidden(10003, "管理员查看模式为只读"))
		return
	}
	if r.Method != http.MethodGet && r.Header.Get("Origin") != s.origin {
		response.Error(w, errs.Forbidden(10003, "查看会话来源不正确"))
		return
	}
	ctx := ctxutil.WithAuthToken(ctxutil.WithReadOnly(ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: v.userID, Role: "user"}), true), "")
	if strings.HasPrefix(target, "/api/agent/") {
		actor, err := s.validate(r.Context(), v.parentHash)
		if err != nil || actor.ID != v.adminID || actor.Role != "admin" {
			response.Error(w, errs.Unauthorized(10004, "管理员会话已失效"))
			return
		}
		ctx = ctxutil.WithViewActor(ctx, actor)
		if strings.HasSuffix(target, "/messages") {
			streamCtx, cancel := context.WithCancel(ctx)
			defer cancel()
			ctx = streamCtx
			go func() {
				timer := time.NewTicker(5 * time.Second)
				defer timer.Stop()
				for {
					select {
					case <-streamCtx.Done():
						return
					case <-timer.C:
						s.mu.Lock()
						current, present := s.items[key]
						s.mu.Unlock()
						if !present || !s.valid(streamCtx, current) {
							cancel()
							return
						}
					}
				}
			}()
		}
	}
	req := r.Clone(ctx)
	req.URL.Path = target
	req.URL.RawPath = ""
	req.RequestURI = ""
	s.downstream.ServeHTTP(w, req)
}

func (s *viewSessions) revoke(w http.ResponseWriter, r *http.Request) {
	u, ok := ctxutil.CurrentUser(r.Context())
	if !ok || u.Role != "admin" {
		response.Error(w, errs.Unauthorized(10004, "未登录"))
		return
	}
	s.mu.Lock()
	if v, exists := s.items[r.PathValue("session")]; exists && v.adminID == u.ID {
		delete(s.items, r.PathValue("session"))
	}
	s.mu.Unlock()
	response.OK(w, nil)
}
