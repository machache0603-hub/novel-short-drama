package execution

import (
	"context"
	"time"
)

// QueueStatus exposes aggregate counts only, never another user's task or provider.
// Numbers describe this process's waiting queue; running jobs are excluded.
type QueueStatus struct {
	Position int `json:"position"`
	Total    int `json:"total"`
}

type queueObserverKey struct{}

func WithQueueObserver(ctx context.Context, observer func(*QueueStatus)) context.Context {
	return context.WithValue(ctx, queueObserverKey{}, observer)
}
func reportQueue(ctx context.Context, status *QueueStatus) {
	if observer, ok := ctx.Value(queueObserverKey{}).(func(*QueueStatus)); ok {
		observer(status)
	}
}

type waiter struct {
	ctx      context.Context
	user     int64
	provider string
	server   bool
}

func (l *Slots) signalLocked() {
	close(l.changed)
	l.changed = make(chan struct{})
}
func (l *Slots) eligible(w *waiter) bool {
	return w.ctx.Err() == nil && (!w.server || (l.serverLimit < 0 || l.active < l.serverLimit) && l.users[w.user] < l.userLimit(w.user)) && (w.provider == "" || l.providers[w.provider] < l.limits.PerProvider)
}
func (l *Slots) removeLocked(w *waiter) {
	for i, item := range l.waiting {
		if item == w {
			copy(l.waiting[i:], l.waiting[i+1:])
			l.waiting[len(l.waiting)-1] = nil
			l.waiting = l.waiting[:len(l.waiting)-1]
			l.signalLocked()
			return
		}
	}
}

func (l *Slots) acquire(ctx context.Context, user int64, provider string, server bool) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	w := &waiter{ctx: ctx, user: user, provider: provider, server: server}
	l.mu.Lock()
	l.waiting = append(l.waiting, w)
	l.signalLocked()
	l.mu.Unlock()
	defer reportQueue(ctx, nil)
	// One cached resource sample per process interval, even with many waiters.
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	var previous QueueStatus
	for {
		l.mu.Lock()
		l.sampleLocked()
		if err := ctx.Err(); err != nil {
			l.removeLocked(w)
			l.mu.Unlock()
			return nil, err
		}
		position, total := 0, 0
		var first *waiter
		for _, item := range l.waiting {
			if item.ctx.Err() != nil {
				continue
			}
			total++
			if item == w {
				position = total
			}
			if first == nil && l.eligible(item) {
				first = item
			}
		}
		// FIFO among eligible jobs: an account/channel at its limit must not
		// prevent unrelated work, or a nested provider acquisition, from running.
		if first == w {
			l.removeLocked(w)
			if server {
				l.active++
				l.users[user]++
			}
			if provider != "" {
				l.providers[provider]++
			}
			l.mu.Unlock()
			return l.release(user, provider, server), nil
		}
		changed := l.changed
		l.mu.Unlock()
		current := QueueStatus{Position: position, Total: total}
		if current != previous {
			reportQueue(ctx, &current)
			previous = current
		}
		select {
		case <-ctx.Done():
		case <-changed:
		case <-ticker.C:
		}
	}
}

// EnableResourceLimits affects future admissions only. Running paid tasks are
// never canceled when the host becomes busy. Tests inject a deterministic probe.
func (l *Slots) EnableResourceLimits(sample func() Resources) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.sample = sample
	l.nextSample = time.Time{}
	l.sampleLocked()
	l.signalLocked()
}
func (l *Slots) sampleLocked() {
	if l.sample == nil || time.Now().Before(l.nextSample) {
		return
	}
	l.nextSample = time.Now().Add(2 * time.Second)
	l.serverLimit = resourceLimit(l.sample(), l.active)
}
func (l *Slots) ServerLimit() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.sampleLocked()
	return l.serverLimit
}
