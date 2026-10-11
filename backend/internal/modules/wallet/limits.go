package wallet

import (
	"backend/internal/pkg/errs"
	"sync"
	"time"
)

type attemptWindow struct {
	Count   int
	Started time.Time
}
type redeemLimiter struct {
	mu    sync.Mutex
	users map[int64]attemptWindow
}

func (l *redeemLimiter) check(id int64) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if l.users == nil {
		l.users = map[int64]attemptWindow{}
	}
	for key, v := range l.users {
		if now.Sub(v.Started) >= time.Minute {
			delete(l.users, key)
		}
	}
	w := l.users[id]
	if w.Count >= 10 {
		return errs.TooManyRequests(140012, "兑换尝试过于频繁，请稍后再试")
	}
	if w.Count == 0 {
		w.Started = now
	}
	w.Count++
	l.users[id] = w
	return nil
}
