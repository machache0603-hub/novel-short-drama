package execution

import "sync"

type workflowLock struct {
	mu   sync.Mutex
	refs int
}

// Locks serializes mutations for the same logical workflow key while allowing
// unrelated users and workflows to proceed independently.
type Locks struct {
	mu      sync.Mutex
	entries map[string]*workflowLock
}

func (l *Locks) Lock(key string) func() {
	l.mu.Lock()
	if l.entries == nil {
		l.entries = map[string]*workflowLock{}
	}
	entry := l.entries[key]
	if entry == nil {
		entry = &workflowLock{}
		l.entries[key] = entry
	}
	entry.refs++
	l.mu.Unlock()
	entry.mu.Lock()
	return func() {
		entry.mu.Unlock()
		l.mu.Lock()
		defer l.mu.Unlock()
		entry.refs--
		if entry.refs == 0 {
			delete(l.entries, key)
		}
	}
}
