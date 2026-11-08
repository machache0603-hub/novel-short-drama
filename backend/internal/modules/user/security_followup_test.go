package user

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"backend/internal/pkg/ctxutil"
)

func TestDistributedLoginFailuresRequireBoundSingleUseProof(t *testing.T) {
	s := newTestService(t)
	hash, _ := hashPassword("ValidPassword123")
	_, err := s.createUser(context.Background(), "email", "admin@example.com", hash, "admin")
	if err != nil {
		t.Fatal(err)
	}
	h := &handler{svc: s, loginLimits: newLoginLimiter()}
	for i := 0; i < accountChallengeLimit; i++ {
		h.loginLimits.failure("admin@example.com", fmt.Sprint(i))
	}
	if !h.loginLimits.allow("admin@example.com", "203.0.113.4") || !h.loginLimits.needsChallenge("admin@example.com") {
		t.Fatal("distributed failures must require proof, not lock")
	}
	login := func(proof string) int {
		r := httptest.NewRequest("POST", "/api/admin/login", strings.NewReader(`{"mode":"password","account":"admin@example.com","password":"ValidPassword123","captchaId":"proof","captchaAnswer":"`+proof+`"}`))
		r.RemoteAddr = "203.0.113.4:4567"
		w := httptest.NewRecorder()
		h.login(w, r)
		var v struct{ Code int }
		_ = json.Unmarshal(w.Body.Bytes(), &v)
		return v.Code
	}
	if got := login(""); got != 20025 {
		t.Fatal(got)
	}
	put := func(scene string) {
		s.codeLimits.challenges["proof"] = codeChallenge{binding: codeBinding("203.0.113.4", scene, "admin@example.com"), digest: sha256.Sum256([]byte("123456")), expires: time.Now().Add(time.Minute)}
	}
	put("login")
	if got := login("123456"); got != 20025 {
		t.Fatal("code sending proof used for password", got)
	}
	put("password")
	if got := login("000000"); got != 20025 {
		t.Fatal(got)
	}
	if got := login("123456"); got != 20025 {
		t.Fatal("reused proof", got)
	}
	put("password")
	if got := login("123456"); got != 0 {
		t.Fatal("legitimate login blocked", got)
	}
	if h.loginLimits.needsChallenge("admin@example.com") {
		t.Fatal("success did not reset account failures")
	}
	if len(s.codeLimits.challenges) != 0 {
		t.Fatal("proof not consumed")
	}
}

func TestAccountChallengeWindowExpiresWithoutGlobalLock(t *testing.T) {
	l := newLoginLimiter()
	now := time.Now()
	l.now = func() time.Time { return now }
	for i := range accountChallengeLimit {
		l.failure("a", fmt.Sprint(i))
	}
	if !l.needsChallenge("a") || l.needsChallenge("b") || !l.allow("a", "fresh") {
		t.Fatal("account challenge boundary")
	}
	now = now.Add(loginWindow)
	if l.needsChallenge("a") {
		t.Fatal("stale failure window")
	}
}

func TestVerifiedCodeBudgetSurvivesAnonymousExhaustion(t *testing.T) {
	l := newCodeLimits()
	now := time.Now()
	l.now = func() time.Time { return now }
	var logs bytes.Buffer
	l.logger = slog.New(slog.NewTextHandler(&logs, nil))
	for _, key := range []string{"global-minute", "global-day"} {
		l.counters[key] = codeCounter{start: now, count: 2000}
	}
	req := SendCodeReq{ClientIP: "fresh-ip", Scene: "register"}
	for range 2 {
		if err := l.allow(req, "legitimate@example.com"); !errors.Is(err, ErrCodeChallenge) {
			t.Fatal(err)
		}
	}
	if strings.Count(logs.String(), "bucket=global-minute") != 1 || strings.Contains(logs.String(), "legitimate") || strings.Contains(logs.String(), "fresh-ip") {
		t.Fatal("unsafe or noisy quota logging", logs.String())
	}
	req.CaptchaID, req.CaptchaAnswer = "proof", "123456"
	proof := codeChallenge{binding: codeBinding(req.ClientIP, req.Scene, "legitimate@example.com"), digest: sha256.Sum256([]byte(req.CaptchaAnswer)), expires: now.Add(time.Minute)}
	l.challenges["proof"] = proof
	if err := l.allow(req, "legitimate@example.com"); err != nil {
		t.Fatal("anonymous pool blocked verified user", err)
	}
	if l.counters["verified-global-minute"].count != 1 || l.counters["global-minute"].count != 2000 {
		t.Fatal("global quotas not isolated")
	}
	l.challenges["proof"] = proof
	if err := l.allow(req, "legitimate@example.com"); !errors.Is(err, ErrCodeSendLimited) {
		t.Fatal("target gap bypassed", err)
	}
	l.counters["verified-global-minute"] = codeCounter{start: now, count: 100}
	l.challenges["proof"] = proof
	if err := l.allow(req, "legitimate@example.com"); !errors.Is(err, ErrCodeSendLimited) {
		t.Fatal("verified hard cap bypassed", err)
	}
}

func TestAdminCookieHostPrefixAndLegacyRemoval(t *testing.T) {
	h := &handler{}
	r := httptest.NewRequest("POST", "/api/admin/login", nil)
	w := httptest.NewRecorder()
	h.setSessionCookie(w, r, "fixture", 60)
	cookies := w.Result().Cookies()
	c := cookies[0]
	if c.Name != ctxutil.AdminSessionCookieName || !strings.HasPrefix(c.Name, "__Host-") || c.Path != "/" || !c.Secure || !c.HttpOnly || c.Domain != "" {
		t.Fatal(c)
	}
	if len(cookies) != 3 || cookies[1].MaxAge != -1 || cookies[2].MaxAge != -1 {
		t.Fatal("legacy cookies retained")
	}
	w = httptest.NewRecorder()
	h.clearSessionCookie(w, r)
	for _, c := range w.Result().Cookies() {
		if c.MaxAge != -1 || !c.Secure {
			t.Fatal("logout cookie", c)
		}
	}
}
