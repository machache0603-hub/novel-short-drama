package execution

import (
	"context"
	"fmt"
	"sync"
	"time"
)

const MaxConcurrency = 64

// Limits controls concurrent workflow work across a user and a provider.
type Limits struct {
	PerUser     int
	PerProvider int
}

// Slots is the concurrency gate shared by workflow execution paths.
type Slots struct {
	mu          sync.Mutex
	users       map[int64]int
	providers   map[string]int
	changed     chan struct{}
	limits      Limits
	userLimits  map[int64]int
	waiting     []*waiter
	active      int
	serverLimit int // zero pauses new work; negative disables the resource ceiling
	sample      func() Resources
	nextSample  time.Time
}

func NewSlots(limits Limits) *Slots {
	if limits.PerUser < 1 {
		limits.PerUser = 8
	}
	if limits.PerProvider < 1 {
		limits.PerProvider = 4
	}
	limits.PerUser = min(limits.PerUser, MaxConcurrency)
	limits.PerProvider = min(limits.PerProvider, MaxConcurrency)
	return &Slots{users: map[int64]int{}, providers: map[string]int{}, changed: make(chan struct{}), limits: limits, userLimits: map[int64]int{}, serverLimit: -1}
}

// UserSnapshot 返回用户实际额度；未单独配置时动态使用全局默认值。
func (l *Slots) UserSnapshot(user int64) (Limits, <-chan struct{}) {
	l.mu.Lock()
	defer l.mu.Unlock()
	limits := l.limits
	limits.PerUser = l.userLimit(user)
	return limits, l.changed
}

func (l *Slots) userLimit(user int64) int {
	if limit := l.userLimits[user]; limit > 0 {
		return limit
	}
	return l.limits.PerUser
}

// SetUserLimit 的零值表示恢复默认；保留占用计数并唤醒等待者。
func (l *Slots) SetUserLimit(user int64, limit int) error {
	if user <= 0 || limit < 0 || limit > MaxConcurrency {
		return fmt.Errorf("用户并发上限必须为 1–%d，或 0 跟随默认", MaxConcurrency)
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.userLimits[user] != limit {
		if limit == 0 {
			delete(l.userLimits, user)
		} else {
			l.userLimits[user] = limit
		}
		close(l.changed)
		l.changed = make(chan struct{})
	}
	return nil
}

// Snapshot 同时读取配置与通知通道，避免读取配置后错过调高额度的通知。
func (l *Slots) Snapshot() (Limits, <-chan struct{}) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.limits, l.changed
}

// SetLimits 保留已占用的额度；降低上限不取消任务，提高上限会唤醒等待者。
func (l *Slots) SetLimits(limits Limits) error {
	if limits.PerUser < 1 || limits.PerUser > MaxConcurrency || limits.PerProvider < 1 || limits.PerProvider > MaxConcurrency {
		return fmt.Errorf("任务并发上限必须为 1–%d", MaxConcurrency)
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if limits != l.limits {
		l.limits = limits
		close(l.changed)
		l.changed = make(chan struct{})
	}
	return nil
}

// Acquire reserves both user and provider capacity atomically.
func (l *Slots) Acquire(ctx context.Context, user int64, provider string) (func(), error) {
	return l.acquire(ctx, user, provider, true)
}

// AcquireProvider reserves only provider capacity for administrative or
// routing calls that do not consume a user slot.
func (l *Slots) AcquireProvider(ctx context.Context, provider string) (func(), error) {
	return l.acquire(ctx, 0, provider, false)
}

func (l *Slots) release(user int64, provider string, server bool) func() {
	return sync.OnceFunc(func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		if server {
			l.active--
		}
		if server {
			l.users[user]--
			if l.users[user] == 0 {
				delete(l.users, user)
			}
		}
		if provider != "" {
			l.providers[provider]--
			if l.providers[provider] == 0 {
				delete(l.providers, provider)
			}
		}
		close(l.changed)
		l.changed = make(chan struct{})
	})
}

// ActiveCounts is useful for diagnostics and tests without exposing mutable
// internal maps.
func (l *Slots) ActiveCounts() (users, providers int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.users), len(l.providers)
}
