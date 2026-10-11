package execution

import (
	"context"
	"sync"
)

// Limits controls concurrent workflow work across a user and a provider.
type Limits struct {
	PerUser     int
	PerProvider int
}

// Slots is the concurrency gate shared by workflow execution paths.
type Slots struct {
	mu        sync.Mutex
	users     map[int64]int
	providers map[string]int
	changed   chan struct{}
	Limits    Limits
}

func NewSlots(limits Limits) *Slots {
	if limits.PerUser < 1 {
		limits.PerUser = 8
	}
	if limits.PerProvider < 1 {
		limits.PerProvider = 4
	}
	limits.PerUser = min(limits.PerUser, 64)
	limits.PerProvider = min(limits.PerProvider, 64)
	return &Slots{users: map[int64]int{}, providers: map[string]int{}, changed: make(chan struct{}), Limits: limits}
}

// Acquire reserves both user and provider capacity atomically.
func (l *Slots) Acquire(ctx context.Context, user int64, provider string) (func(), error) {
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		l.mu.Lock()
		if l.users[user] < l.Limits.PerUser && (provider == "" || l.providers[provider] < l.Limits.PerProvider) {
			l.users[user]++
			if provider != "" {
				l.providers[provider]++
			}
			l.mu.Unlock()
			return l.release(user, provider), nil
		}
		changed := l.changed
		l.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-changed:
		}
	}
}

// AcquireProvider reserves only provider capacity for administrative or
// routing calls that do not consume a user slot.
func (l *Slots) AcquireProvider(ctx context.Context, provider string) (func(), error) {
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		l.mu.Lock()
		if l.providers[provider] < l.Limits.PerProvider {
			l.providers[provider]++
			l.mu.Unlock()
			return l.release(0, provider), nil
		}
		changed := l.changed
		l.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-changed:
		}
	}
}

func (l *Slots) release(user int64, provider string) func() {
	return func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		if user != 0 {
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
	}
}

// ActiveCounts is useful for diagnostics and tests without exposing mutable
// internal maps.
func (l *Slots) ActiveCounts() (users, providers int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.users), len(l.providers)
}
