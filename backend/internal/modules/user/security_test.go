package user

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestRequestIPTrustsOnlyLoopbackProxy(t *testing.T) {
	for _, tc := range []struct{ peer, want string }{{"203.0.113.5:22", "203.0.113.5"}, {"10.0.0.2:22", "10.0.0.2"}, {"127.0.0.1:22", "198.51.100.4"}, {"[::1]:22", "198.51.100.4"}} {
		r := httptest.NewRequest("POST", "http://example.com", nil)
		r.RemoteAddr = tc.peer
		r.Header.Set("X-Real-IP", "198.51.100.4")
		if got := requestIP(r); got != tc.want {
			t.Errorf("%s: %s", tc.peer, got)
		}
	}
}
func TestAccountLockCannotBeTriggeredFromAnotherIP(t *testing.T) {
	l := newLoginLimiter()
	for range accountFailLimit {
		l.failure("admin@example.com", "203.0.113.8")
	}
	if l.allow("admin@example.com", "203.0.113.8") || !l.allow("admin@example.com", "198.51.100.9") {
		t.Fatal("account lock leaked across IPs")
	}
	l.success("admin@example.com", "203.0.113.8")
	if !l.allow("admin@example.com", "203.0.113.8") {
		t.Fatal("successful login did not reset pair")
	}
}
func TestAuthResponseNeverSerializesToken(t *testing.T) {
	b, _ := json.Marshal(AuthResp{Token: "secret-value"})
	if strings.Contains(string(b), "token") || strings.Contains(string(b), "secret-value") {
		t.Fatal(string(b))
	}
}
func TestSendCodeDoesNotDiscloseAccountExistence(t *testing.T) {
	s := newTestService(t)
	s.sender = &fakeSender{}
	s.allowDevCode = false
	_, _ = s.createUser(context.Background(), "email", "known@example.com", "", "user")
	var baseline string
	for i, tc := range []struct{ target, scene string }{{"known@example.com", "register"}, {"missing@example.com", "register"}, {"known@example.com", "reset"}, {"missing@example.com", "reset"}} {
		s.codeLimits = newCodeLimits()
		s.codes = newCodeStore()
		v, err := s.SendCode(context.Background(), SendCodeReq{Target: tc.target, Scene: tc.scene, ClientIP: fmt.Sprint(i)})
		if err != nil {
			t.Fatal(err)
		}
		b, _ := json.Marshal(v)
		if baseline == "" {
			baseline = string(b)
		} else if string(b) != baseline {
			t.Fatalf("enumeration via %s/%s: %s", tc.scene, tc.target, b)
		}
	}
}
func TestCodeLimitsAtomicAcrossScenesAndIPs(t *testing.T) {
	l := newCodeLimits()
	var wg sync.WaitGroup
	var sent atomic.Int32
	for i := range 30 {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if l.allow(SendCodeReq{ClientIP: fmt.Sprint(i), Scene: []string{"login", "reset", "register"}[i%3]}, "victim@example.com") == nil {
				sent.Add(1)
			}
		}(i)
	}
	wg.Wait()
	if sent.Load() != 1 {
		t.Fatal("target cooldown bypassed", sent.Load())
	}
	base := time.Now()
	l = newCodeLimits()
	l.now = func() time.Time { return base }
	for i := range 100 {
		if err := l.allow(SendCodeReq{ClientIP: fmt.Sprint(i), Scene: "login"}, fmt.Sprintf("%d@example.com", i)); err != nil {
			t.Fatal(i, err)
		}
	}
	if err := l.allow(SendCodeReq{ClientIP: "extra", Scene: "login"}, "extra@example.com"); !errors.Is(err, ErrCodeSendLimited) {
		t.Fatal("global fuse", err)
	}
}
func TestCodeChallengeIsBoundSingleUseAndDoesNotBypassHardLimits(t *testing.T) {
	l := newCodeLimits()
	base := time.Now()
	l.now = func() time.Time { return base }
	for i := range 3 {
		if err := l.allow(SendCodeReq{ClientIP: "ip", Scene: "login"}, fmt.Sprintf("%d@example.com", i)); err != nil {
			t.Fatal(err)
		}
	}
	req := SendCodeReq{ClientIP: "ip", Scene: "login", CaptchaID: "proof", CaptchaAnswer: "123456"}
	if err := l.allow(req, "next@example.com"); !errors.Is(err, ErrCodeChallenge) {
		t.Fatal(err)
	}
	proof := codeChallenge{binding: codeBinding("ip", "login", "next@example.com"), digest: sha256.Sum256([]byte("123456")), expires: base.Add(time.Minute)}
	l.challenges[req.CaptchaID] = proof
	if err := l.allow(req, "wrong@example.com"); !errors.Is(err, ErrCodeChallenge) {
		t.Fatal("target binding", err)
	}
	l.challenges[req.CaptchaID] = proof
	if err := l.allow(req, "next@example.com"); err != nil {
		t.Fatal(err)
	}
	if err := l.allow(req, "next@example.com"); !errors.Is(err, ErrCodeChallenge) {
		t.Fatal("replayed proof", err)
	}
	l.challenges[req.CaptchaID] = proof
	if err := l.allow(req, "next@example.com"); !errors.Is(err, ErrCodeSendLimited) {
		t.Fatal("captcha bypassed target limit", err)
	}
}

func TestCodeDailyLimitsAndWindowReset(t *testing.T) {
	for _, scope := range []string{"ip", "target", "global"} {
		t.Run(scope, func(t *testing.T) {
			l := newCodeLimits()
			now := time.Now()
			l.now = func() time.Time { return now }
			limit := 100
			if scope == "target" {
				limit = 10
			}
			if scope == "global" {
				limit = 2000
			}
			for i := 0; i <= limit; i++ {
				ip, target := fmt.Sprint(i), fmt.Sprintf("%d@example.com", i)
				if scope == "ip" {
					ip = "same-ip"
				}
				if scope == "target" {
					target = "same@example.com"
				}
				req := SendCodeReq{ClientIP: ip, Scene: "login", CaptchaID: "proof", CaptchaAnswer: "123456"}
				l.challenges[req.CaptchaID] = codeChallenge{binding: codeBinding(ip, req.Scene, target), digest: sha256.Sum256([]byte(req.CaptchaAnswer)), expires: now.Add(time.Minute)}
				err := l.allow(req, target)
				if i < limit && err != nil {
					t.Fatal(i, err)
				}
				if i == limit && !errors.Is(err, ErrCodeSendLimited) {
					t.Fatal("daily limit", err)
				}
				// Spread global traffic over 34 minutes; same target over 11 minutes.
				if scope == "global" && i%90 == 89 || scope != "global" {
					now = now.Add(time.Minute)
				}
			}
			now = now.Add(24 * time.Hour)
			if err := l.allow(SendCodeReq{ClientIP: "same-ip", Scene: "register"}, "same@example.com"); err != nil {
				t.Fatal("window did not reset", err)
			}
		})
	}
}

func TestCodeChallengeRejectsExpiredAndWrongIdentity(t *testing.T) {
	for _, changed := range []string{"ip", "scene", "expired", "answer"} {
		l := newCodeLimits()
		now := time.Now()
		l.now = func() time.Time { return now }
		req := SendCodeReq{ClientIP: "ip", Scene: "login", CaptchaID: "proof", CaptchaAnswer: "123456"}
		proof := codeChallenge{binding: codeBinding("ip", "login", "a@example.com"), digest: sha256.Sum256([]byte(req.CaptchaAnswer)), expires: now.Add(time.Minute)}
		if changed == "ip" {
			req.ClientIP = "other"
		}
		if changed == "scene" {
			req.Scene = "reset"
		}
		if changed == "expired" {
			proof.expires = now
		}
		if changed == "answer" {
			req.CaptchaAnswer = "654321"
		}
		l.counters["soft:"+limitKey("ip", req.ClientIP)] = codeCounter{start: now, count: 3}
		l.challenges[req.CaptchaID] = proof
		if err := l.allow(req, "a@example.com"); !errors.Is(err, ErrCodeChallenge) {
			t.Fatal(changed, err)
		}
		if len(l.challenges) != 0 {
			t.Fatal("proof can be replayed")
		}
	}
}
