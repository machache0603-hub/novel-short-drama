package app

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"sync"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
)

type canvasUsageWrite struct {
	record domain.UsageRecord
	hash   [32]byte
}
type canvasUsageOwnerSync struct {
	running   bool
	pending   map[string]canvasUsageWrite
	confirmed map[string][32]byte
}
type canvasUsageSynchronizer struct {
	mu     sync.Mutex
	owners map[int64]*canvasUsageOwnerSync
}

func canvasUsageHash(record *domain.UsageRecord) ([32]byte, []byte, error) {
	data, err := json.Marshal(record)
	return sha256.Sum256(data), data, err
}
func (s *service) canvasUsageConfirmed(owner int64, record *domain.UsageRecord) bool {
	if record == nil {
		return false
	}
	hash, _, err := canvasUsageHash(record)
	if err != nil {
		return false
	}
	return s.canvasUsageHashConfirmed(owner, record.ID, hash)
}
func (s *service) canvasUsageHashConfirmed(owner int64, id string, hash [32]byte) bool {
	s.canvasUsageSync.mu.Lock()
	defer s.canvasUsageSync.mu.Unlock()
	entry := s.canvasUsageSync.owners[owner]
	if entry == nil {
		return false
	}
	value, ok := entry.confirmed[id]
	return ok && value == hash
}

// 任务及原审计先落盘。用量索引在账号串行队列补写，不再为清 pending 二次写整份状态。
func (s *service) enqueueCanvasUsage(owner int64, state domain.CanvasVideoState) {
	if s.usage == nil {
		return
	}
	writes := map[string]canvasUsageWrite{}
	for _, j := range state.Jobs {
		if !j.UsageSyncPending || j.UsageRecord == nil {
			continue
		}
		if j.UsageRecord.UserID != owner || j.UsageRecord.ID != canvasUsageID(owner, j.ID) {
			continue
		}
		hash, data, err := canvasUsageHash(j.UsageRecord)
		if err != nil {
			continue
		}
		if s.canvasUsageHashConfirmed(owner, j.UsageRecord.ID, hash) {
			continue
		}
		var copy domain.UsageRecord
		if json.Unmarshal(data, &copy) != nil {
			continue
		}
		writes[copy.ID] = canvasUsageWrite{record: copy, hash: hash}
	}
	if len(writes) == 0 {
		return
	}
	s.imageDeliveryLifecycle.Lock()
	defer s.imageDeliveryLifecycle.Unlock()
	if s.imageDeliveryClosing || s.imageDeliveryCtx != nil && s.imageDeliveryCtx.Err() != nil {
		return
	}
	s.canvasUsageSync.mu.Lock()
	defer s.canvasUsageSync.mu.Unlock()
	if s.canvasUsageSync.owners == nil {
		s.canvasUsageSync.owners = map[int64]*canvasUsageOwnerSync{}
	}
	entry := s.canvasUsageSync.owners[owner]
	if entry == nil {
		entry = &canvasUsageOwnerSync{pending: map[string]canvasUsageWrite{}, confirmed: map[string][32]byte{}}
		s.canvasUsageSync.owners[owner] = entry
	}
	for id, value := range writes {
		if old, ok := entry.confirmed[id]; !ok || old != value.hash {
			entry.pending[id] = value
		}
	}
	if entry.running || len(entry.pending) == 0 {
		return
	}
	entry.running = true
	s.imageDeliveryWG.Add(1)
	ctx := s.imageDeliveryCtx
	if ctx == nil {
		ctx = context.Background()
	}
	go s.runCanvasUsageSync(ctx, s.usage, entry)
}

func (s *service) runCanvasUsageSync(ctx context.Context, sink *repository.UsageStore, entry *canvasUsageOwnerSync) {
	defer s.imageDeliveryWG.Done()
	for {
		s.canvasUsageSync.mu.Lock()
		if ctx.Err() != nil || len(entry.pending) == 0 {
			entry.running = false
			s.canvasUsageSync.mu.Unlock()
			return
		}
		var value canvasUsageWrite
		var id string
		for id, value = range entry.pending {
			delete(entry.pending, id)
			break
		}
		s.canvasUsageSync.mu.Unlock()
		err := sink.Save(ctx, value.record)
		s.canvasUsageSync.mu.Lock()
		if err == nil {
			entry.confirmed[id] = value.hash
		} else if _, newer := entry.pending[id]; !newer {
			entry.pending[id] = value
		}
		s.canvasUsageSync.mu.Unlock()
		if err != nil {
			if s.logger != nil {
				s.logger.Warn("canvas_usage_sync_failed")
			}
			timer := time.NewTimer(2 * time.Second)
			select {
			case <-ctx.Done():
				if !timer.Stop() {
					select {
					case <-timer.C:
					default:
					}
				}
			case <-timer.C:
			}
		}
	}
}
