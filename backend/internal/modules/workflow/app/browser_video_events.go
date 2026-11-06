package app

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"sync"
)

type browserRunWatchKey struct {
	owner         int64
	workflow, run string
}

// Buffered wakeups coalesce bursts. The durable state remains the source of
// truth; subscriptions contain no prompts, credentials or result payloads.
type browserRunEvents struct {
	mu        sync.Mutex
	listeners map[browserRunWatchKey]map[chan struct{}]struct{}
}

func (b *browserRunEvents) subscribe(key browserRunWatchKey) (<-chan struct{}, func()) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.listeners == nil {
		b.listeners = make(map[browserRunWatchKey]map[chan struct{}]struct{})
	}
	if b.listeners[key] == nil {
		b.listeners[key] = make(map[chan struct{}]struct{})
	}
	ch := make(chan struct{}, 1)
	b.listeners[key][ch] = struct{}{}
	return ch, func() {
		b.mu.Lock()
		defer b.mu.Unlock()
		delete(b.listeners[key], ch)
		if len(b.listeners[key]) == 0 {
			delete(b.listeners, key)
		}
	}
}

func (b *browserRunEvents) notify(owner int64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	// Other queued jobs can also move forward when this owner's job changes.
	for key, listeners := range b.listeners {
		if key.owner != owner {
			continue
		}
		for ch := range listeners {
			select {
			case ch <- struct{}{}:
			default:
			}
		}
	}
}

func (s *service) WatchBrowserRun(ctx context.Context, workflow, run string) (<-chan struct{}, func(), error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return nil, nil, err
	}
	// Subscribe before the snapshot so an update between verification and the
	// first SSE frame cannot be lost. Unauthorized subscribers are removed.
	ch, cancel := s.browserEvents.subscribe(browserRunWatchKey{u.ID, workflow, run})
	if _, err := s.browserRun(ctx, workflow, run); err != nil {
		cancel()
		return nil, nil, err
	}
	return ch, cancel, nil
}

func browserRunUpdate(run RunDTO, since uint64, offset int) RunUpdateDTO {
	run = previewRun(run)
	// Stable, JS-safe snapshot cursor (not a monotonic sequence). Queue position
	// and publication change independently of a job's submission revision.
	data, _ := json.Marshal(run)
	hash := sha256.Sum256(data)
	version := binary.BigEndian.Uint64(hash[:8]) & ((1 << 52) - 1)
	if version == 0 {
		version = 1
	}
	changed := since != version || offset < 0 || offset > len(run.Logs)
	dto := RunUpdateDTO{ID: run.ID, Version: version, Reset: changed, Status: run.Status, States: map[string]NodeRunDTO{}, Logs: []LogEntry{}, LogOffset: len(run.Logs)}
	if changed {
		dto.States, dto.Logs = run.States, run.Logs
	}
	return dto
}
