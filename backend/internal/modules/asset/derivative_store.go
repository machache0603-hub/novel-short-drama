package asset

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// 派生文件可随时重建；数据库或原始资产文件始终是唯一原件。
type derivativeRecord struct {
	Version  string  `json:"version"`
	Mime     string  `json:"mime,omitempty"`
	Data     []byte  `json:"data,omitempty"`
	Width    int     `json:"width,omitempty"`
	Height   int     `json:"height,omitempty"`
	Duration float64 `json:"duration,omitempty"`
	SHA256   string  `json:"sha256,omitempty"`
	ETag     string  `json:"etag,omitempty"`
}

type derivativeStore struct {
	root      string
	mu        sync.Mutex
	lastSweep time.Time
}

func newDerivativeStore(root string) *derivativeStore {
	return &derivativeStore{root: filepath.Join(root, ".media-previews-v1")}
}

func (d *derivativeStore) filename(owner int64, id, version, variant string) string {
	key := fmt.Sprintf("%d\x00%s\x00%s\x00%s", owner, id, version, variant)
	return filepath.Join(d.root, fmt.Sprintf("%x.json", sha256.Sum256([]byte(key))))
}

func (d *derivativeStore) read(ctx context.Context, owner int64, id, version, variant string) (*derivativeRecord, bool) {
	if d == nil || ctx.Err() != nil {
		return nil, false
	}
	name := d.filename(owner, id, version, variant)
	f, err := os.Open(name)
	if err != nil {
		return nil, false
	}
	defer f.Close()
	var record derivativeRecord
	if json.NewDecoder(io.LimitReader(f, 24<<20)).Decode(&record) != nil || record.Version != version {
		return nil, false
	}
	// 只更新派生缓存的访问时间，不改变资产内容版本或元数据。
	_ = os.Chtimes(name, time.Now(), time.Now())
	return &record, true
}

func (d *derivativeStore) write(ctx context.Context, owner int64, id, variant string, record derivativeRecord) {
	if d == nil || ctx.Err() != nil || len(record.Data) > 16<<20 {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if os.MkdirAll(d.root, 0700) != nil {
		return
	}
	f, err := os.CreateTemp(d.root, ".writing-")
	if err != nil {
		return
	}
	name := f.Name()
	defer os.Remove(name)
	err = json.NewEncoder(f).Encode(record)
	closeErr := f.Close()
	if err != nil || closeErr != nil || ctx.Err() != nil {
		return
	}
	if os.Rename(name, d.filename(owner, id, record.Version, variant)) != nil {
		return
	}
	if time.Since(d.lastSweep) < time.Minute {
		return
	}
	d.lastSweep = time.Now()
	entries, _ := os.ReadDir(d.root)
	type item struct {
		name string
		size int64
		at   time.Time
	}
	items := []item{}
	var total int64
	for _, entry := range entries {
		if entry.IsDir() || len(entry.Name()) != 69 || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		items = append(items, item{entry.Name(), info.Size(), info.ModTime()})
		total += info.Size()
	}
	sort.Slice(items, func(i, j int) bool { return items[i].at.Before(items[j].at) })
	for i, item := range items {
		if total <= 2<<30 && len(items)-i <= 20000 {
			break
		}
		if os.Remove(filepath.Join(d.root, item.name)) == nil {
			total -= item.size
		}
	}
}
