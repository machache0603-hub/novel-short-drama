package asset

import (
	"container/list"
	"context"
	"sync"
)

const (
	previewCacheBytes = 64 << 20
	previewCacheItems = 512
	previewWorkers    = 2
)

type previewKey struct {
	owner    int64
	id       string
	revision int64
	version  string
	bytes    int64
	size     int
}

type previewEntry struct {
	key  previewKey
	file *previewFile
}
type previewFlight struct {
	done chan struct{}
	file *previewFile
	err  error
}

// The encoded derivatives, LRU entries and concurrent original decodes all
// have independent bounds. No original image bytes are retained by the cache.
type previewCache struct {
	mu      sync.Mutex
	entries map[previewKey]*list.Element
	lru     *list.List
	bytes   int
	flights map[previewKey]*previewFlight
	gate    chan struct{}
}

func newPreviewCache() *previewCache {
	return &previewCache{entries: make(map[previewKey]*list.Element), lru: list.New(), flights: make(map[previewKey]*previewFlight), gate: make(chan struct{}, previewWorkers)}
}

func (c *previewCache) load(ctx context.Context, key previewKey, generate func() (*previewFile, error)) (*previewFile, error) {
	return c.loadPrepared(ctx, key, nil, generate)
}

// Slow media preparation has its own single-worker gate. It must not reserve
// either image decoder while waiting for FFmpeg or for another video's poster.
func (c *previewCache) loadPrepared(ctx context.Context, key previewKey, prepare func() error, generate func() (*previewFile, error)) (*previewFile, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	c.mu.Lock()
	if el := c.entries[key]; el != nil {
		c.lru.MoveToFront(el)
		file := el.Value.(previewEntry).file
		c.mu.Unlock()
		return file, nil
	}
	if f := c.flights[key]; f != nil {
		c.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-f.done:
			return f.file, f.err
		}
	}
	f := &previewFlight{done: make(chan struct{})}
	c.flights[key] = f
	c.mu.Unlock()
	if prepare != nil {
		f.err = prepare()
	}
	if f.err == nil {
		select {
		case c.gate <- struct{}{}:
			if err := ctx.Err(); err != nil {
				f.err = err
			} else {
				f.file, f.err = generate()
			}
			<-c.gate
		case <-ctx.Done():
			f.err = ctx.Err()
		}
	}
	c.mu.Lock()
	if f.err == nil && len(f.file.data) <= previewCacheBytes {
		el := c.lru.PushFront(previewEntry{key: key, file: f.file})
		c.entries[key] = el
		c.bytes += len(f.file.data)
		for c.bytes > previewCacheBytes || c.lru.Len() > previewCacheItems {
			old := c.lru.Back()
			entry := old.Value.(previewEntry)
			c.bytes -= len(entry.file.data)
			delete(c.entries, entry.key)
			c.lru.Remove(old)
		}
	}
	delete(c.flights, key)
	close(f.done)
	c.mu.Unlock()
	return f.file, f.err
}
