// Package keylock serializes related operations without blocking other tenants.
package keylock

import "sync"

type entry struct {
	mu   sync.Mutex
	refs int
}
type Locks struct {
	mu      sync.Mutex
	entries map[int64]*entry
}

func (l *Locks) Lock(key int64) func() {
	l.mu.Lock()
	if l.entries == nil {
		l.entries = make(map[int64]*entry)
	}
	e := l.entries[key]
	if e == nil {
		e = &entry{}
		l.entries[key] = e
	}
	e.refs++
	l.mu.Unlock()
	e.mu.Lock()
	return func() {
		e.mu.Unlock()
		l.mu.Lock()
		defer l.mu.Unlock()
		e.refs--
		if e.refs == 0 {
			delete(l.entries, key)
		}
	}
}
