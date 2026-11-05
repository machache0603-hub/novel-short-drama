package filedownload

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

const segmentSize int64 = 1 << 20

type cacheManifest struct {
	Version  int    `json:"version"`
	Resource string `json:"resource"`
	ETag     string `json:"etag"`
	Size     int64  `json:"size"`
}

// Cache contains only file validators and checksummed original-file fragments.
// A delivery owns one cache; its parallel workers write distinct chunk files.
// Credentials, signed URLs, prompts and user names never enter this directory.
type Cache struct {
	root *os.Root
	path string
}
type cacheContextKey struct{}

func NewCache(parent, deliveryID string) (*Cache, error) {
	name := fmt.Sprintf("%x", sha256.Sum256([]byte(deliveryID)))
	dir := filepath.Join(parent, name)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, fmt.Errorf("create image download cache: %w", err)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, fmt.Errorf("open image download cache: %w", err)
	}
	return &Cache{root: root, path: dir}, nil
}

func WithCache(ctx context.Context, cache *Cache) context.Context {
	return context.WithValue(ctx, cacheContextKey{}, cache)
}

// Invalid image bytes must not become a permanently reusable complete cache.
func DiscardCachedFile(ctx context.Context) {
	if cache, _ := ctx.Value(cacheContextKey{}).(*Cache); cache != nil {
		_ = cache.Clear()
	}
}
func (c *Cache) Close() error { return c.root.Close() }

// Remove only cache-owned names through a confined filesystem root. A cache
// is discarded before retiring its durable delivery, so crashes can retry cleanup.
func (c *Cache) Clear() error {
	entries, err := c.root.Open(".")
	if err != nil {
		return err
	}
	names, err := entries.Readdirnames(-1)
	entries.Close()
	if err != nil {
		return err
	}
	for _, name := range names {
		if name == "manifest.json" || cachePartName(name) {
			if err := c.root.Remove(name); err != nil && !errors.Is(err, os.ErrNotExist) {
				return err
			}
		}
	}
	return nil
}

func cachePartName(name string) bool {
	if len(name) == 8 && name[:4] == "part" {
		for _, v := range name[4:] {
			if v < '0' || v > '9' {
				return false
			}
		}
		return true
	}
	if len(name) == 37 && name[:5] == ".tmp-" {
		_, err := hex.DecodeString(name[5:])
		return err == nil
	}
	return false
}

func (c *Cache) RemoveEmptyDirectory() { _ = os.Remove(c.path) }

func (c *Cache) write(name string, data []byte) error {
	random := make([]byte, 16)
	if _, err := rand.Read(random); err != nil {
		return err
	}
	temp := ".tmp-" + hex.EncodeToString(random)
	f, err := c.root.OpenFile(temp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer c.root.Remove(temp)
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return c.root.Rename(temp, name)
}

func (c *Cache) prepare(value cacheManifest) error {
	f, err := c.root.Open("manifest.json")
	if err == nil {
		var old cacheManifest
		err = json.NewDecoder(io.LimitReader(f, 4096)).Decode(&old)
		f.Close()
		if err == nil && old == value {
			return nil
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := c.Clear(); err != nil {
		return err
	}
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return c.write("manifest.json", data)
}

// A fully cached original can finish after restart even if its signed URL has
// since expired. Partial caches must still probe and match the remote validator.
func (c *Cache) completed(resource string) []byte {
	f, err := c.root.Open("manifest.json")
	if err != nil {
		return nil
	}
	var value cacheManifest
	err = json.NewDecoder(io.LimitReader(f, 4096)).Decode(&value)
	f.Close()
	if err != nil || value.Version != 1 || value.Resource != resource || strongETag(value.ETag) == "" || value.Size <= 0 || value.Size > MaxBytes {
		return nil
	}
	var result []byte
	for index, offset := 0, int64(0); offset < value.Size; index, offset = index+1, offset+segmentSize {
		size := min(segmentSize, value.Size-offset)
		part, err := c.readPart(index, size)
		if err != nil || int64(len(part)) != size {
			return nil
		}
		result = append(result, part...)
	}
	return result
}

func (c *Cache) readPart(index int, maxSize int64) ([]byte, error) {
	name := fmt.Sprintf("part%04d", index)
	f, err := c.root.Open(name)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	data, err := io.ReadAll(io.LimitReader(f, maxSize+sha256.Size+1))
	f.Close()
	if err != nil {
		return nil, err
	}
	if len(data) >= sha256.Size && int64(len(data)) <= maxSize+sha256.Size {
		sum := sha256.Sum256(data[sha256.Size:])
		if bytes.Equal(sum[:], data[:sha256.Size]) {
			return data[sha256.Size:], nil
		}
	}
	// A torn or corrupted local part is redownloaded, never concatenated.
	if err := c.root.Remove(name); err != nil {
		return nil, err
	}
	return nil, nil
}

func (c *Cache) savePart(index int, data []byte) error {
	sum := sha256.Sum256(data)
	stored := make([]byte, sha256.Size+len(data))
	copy(stored, sum[:])
	copy(stored[sha256.Size:], data)
	return c.write(fmt.Sprintf("part%04d", index), stored)
}
