package user

import (
	"backend/internal/pkg/clientip"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"sync"
	"time"
)

const (
	loginWindow           = 15 * time.Minute
	loginBlock            = 10 * time.Minute
	accountFailLimit      = 5
	accountChallengeLimit = 10
	ipFailLimit           = 20
	loginSweepEntries     = 1024
)

type loginAttempt struct {
	started      time.Time
	lastSeen     time.Time
	failures     int
	blockedUntil time.Time
}

// loginLimiter 同时按账号与来源 IP 限制失败登录；只保存在内存中，不记录明文账号。
type loginLimiter struct {
	mu      sync.Mutex
	entries map[string]loginAttempt
	now     func() time.Time
}

func newLoginLimiter() *loginLimiter {
	return &loginLimiter{entries: map[string]loginAttempt{}, now: time.Now}
}

func (l *loginLimiter) allow(account, ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if len(l.entries) >= loginSweepEntries {
		l.sweep(now)
	}
	return l.allowedKey(limitKey("account-ip", account+"\x00"+ip), now) && l.allowedKey(limitKey("ip", ip), now)
}

func (l *loginLimiter) failure(account, ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.addFailure(limitKey("account-ip", account+"\x00"+ip), accountFailLimit, now)
	l.addFailure(limitKey("ip", ip), ipFailLimit, now)
	l.addFailure(limitKey("account", account), 0, now)
}

// Distributed failures require a one-use proof, never a global account lock.
func (l *loginLimiter) needsChallenge(account string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	e := l.entries[limitKey("account", account)]
	return l.now().Sub(e.started) < loginWindow && e.failures >= accountChallengeLimit
}

func (l *loginLimiter) success(account string, ips ...string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.entries, limitKey("account", account))
	for _, ip := range ips {
		delete(l.entries, limitKey("account-ip", account+"\x00"+ip))
	}
}

func (l *loginLimiter) allowedKey(key string, now time.Time) bool {
	e, ok := l.entries[key]
	if !ok {
		return true
	}
	if !e.blockedUntil.IsZero() && now.Before(e.blockedUntil) {
		return false
	}
	if now.Sub(e.started) >= loginWindow || (!e.blockedUntil.IsZero() && !now.Before(e.blockedUntil)) {
		delete(l.entries, key)
	}
	return true
}

func (l *loginLimiter) addFailure(key string, limit int, now time.Time) {
	e := l.entries[key]
	if e.started.IsZero() || now.Sub(e.started) >= loginWindow {
		e = loginAttempt{started: now}
	}
	e.lastSeen = now
	e.failures++
	if limit > 0 && e.failures >= limit {
		e.blockedUntil = now.Add(loginBlock)
	}
	l.entries[key] = e
}

func (l *loginLimiter) sweep(now time.Time) {
	for key, entry := range l.entries {
		if now.Sub(entry.lastSeen) > loginWindow+loginBlock {
			delete(l.entries, key)
		}
	}
}

func limitKey(scope, value string) string {
	sum := sha256.Sum256([]byte(scope + "|" + value))
	return scope + ":" + hex.EncodeToString(sum[:])
}

// Shared resolver accepts forwarded IPs only from configured trusted peers.
func requestIP(r *http.Request) string { return clientip.Address(r) }
