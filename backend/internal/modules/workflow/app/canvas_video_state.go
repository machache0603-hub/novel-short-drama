package app

import (
	"context"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

// 每个账号独立串行，缓存只保留心跳和审计修订标记。
type canvasAccountState struct {
	mu          sync.Mutex
	heartbeats  map[canvasDeviceKey]canvasHeartbeat
	usageStamps map[string]canvasUsageStamp
}

func (s *service) canvasAccount(owner int64) *canvasAccountState {
	if value, ok := s.canvasAccounts.Load(owner); ok {
		return value.(*canvasAccountState)
	}
	value, _ := s.canvasAccounts.LoadOrStore(owner, &canvasAccountState{heartbeats: map[canvasDeviceKey]canvasHeartbeat{}, usageStamps: map[string]canvasUsageStamp{}})
	return value.(*canvasAccountState)
}
func (s *service) canvasMutexForOwner(ctx context.Context, owner int64) *sync.Mutex {
	// 不为伪造令牌中的不存在账号建立常驻锁条目。
	if owner > 0 && s.canvasVideos != nil {
		if exists, err := s.canvasVideos.OwnerExists(ctx, owner); err == nil && !exists {
			owner = 0
		}
	}
	return &s.canvasAccount(owner).mu
}
func (s *service) canvasTokenMutex(ctx context.Context, token string) *sync.Mutex {
	parts := strings.Split(token, ".")
	var owner int64
	if len(parts) == 4 && parts[0] == "cv" {
		owner, _ = strconv.ParseInt(parts[1], 10, 64)
		if owner < 0 {
			owner = 0
		}
	}
	return s.canvasMutexForOwner(ctx, owner)
}
func (s *service) canvasUserMutex(ctx context.Context) *sync.Mutex {
	user, _ := ctxutil.CurrentUser(ctx)
	return &s.canvasAccount(user.ID).mu
}

type canvasDeviceKey struct {
	owner  int64
	device string
}
type canvasHeartbeat struct{ seen, durable time.Time }

// 修订及发布状态覆盖任务审计的业务变更；租约/设备心跳不产生新审计。
type canvasUsageStamp struct {
	revision                                    uint64
	phase, submission, reason, status, finished string
	paused, published, hasPercent               bool
	percent                                     uint64
}

func canvasAuditStamp(j domain.CanvasVideoJob) canvasUsageStamp {
	v := canvasUsageStamp{revision: j.Revision, phase: j.Phase, submission: j.Submission, reason: j.Reason, status: j.Run.Status, finished: j.Run.FinishedAt, paused: j.Paused, published: j.Published}
	if j.GenerationPercent != nil {
		v.hasPercent = true
		v.percent = math.Float64bits(*j.GenerationPercent)
	}
	return v
}

// 调用方持有 canvasMu。缓存只含心跳和小修订标记，不缓存完整账号状态。
func (s *service) loadCanvasState(ctx context.Context, owner int64) (domain.CanvasVideoState, error) {
	state, err := s.canvasVideos.Load(ctx, owner)
	if err != nil {
		return state, err
	}
	if len(state.Devices) == 0 && len(state.Jobs) == 0 && len(state.Sessions) == 0 {
		return state, nil
	}
	account := s.canvasAccount(owner)
	if account.heartbeats == nil {
		account.heartbeats = map[canvasDeviceKey]canvasHeartbeat{}
	}
	for i, d := range state.Devices {
		key := canvasDeviceKey{owner, d.ID}
		h := account.heartbeats[key]
		h.durable = d.LastSeen
		if d.LastSeen.After(h.seen) {
			h.seen = d.LastSeen
		}
		account.heartbeats[key] = h
		if h.seen.After(d.LastSeen) {
			state.Devices[i].LastSeen = h.seen
		}
	}
	if account.usageStamps == nil {
		account.usageStamps = map[string]canvasUsageStamp{}
	}
	for _, j := range state.Jobs {
		if _, ok := account.usageStamps[j.ID]; !ok {
			account.usageStamps[j.ID] = canvasAuditStamp(j)
		}
	}
	return state, nil
}

func (s *service) touchCanvasDevice(owner int64, device string, state *domain.CanvasVideoState) {
	account := s.canvasAccount(owner)
	if account.heartbeats == nil {
		account.heartbeats = map[canvasDeviceKey]canvasHeartbeat{}
	}
	key := canvasDeviceKey{owner, device}
	h := account.heartbeats[key]
	h.seen = time.Now()
	account.heartbeats[key] = h
	for i := range state.Devices {
		if state.Devices[i].ID == device {
			state.Devices[i].LastSeen = h.seen
			break
		}
	}
}

func (s *service) writeCanvasState(ctx context.Context, owner int64, state domain.CanvasVideoState) error {
	account := s.canvasAccount(owner)
	if account.heartbeats == nil {
		account.heartbeats = map[canvasDeviceKey]canvasHeartbeat{}
	}
	// 只随真实写入持久化，30 秒内保留原落盘值；在线投影始终用内存值。
	for i, d := range state.Devices {
		if h, ok := account.heartbeats[canvasDeviceKey{owner, d.ID}]; ok {
			if h.seen.Sub(h.durable) >= 30*time.Second {
				state.Devices[i].LastSeen = h.seen
			} else {
				state.Devices[i].LastSeen = h.durable
			}
		}
	}
	if err := s.canvasVideos.Save(ctx, owner, state); err != nil {
		return err
	}
	for _, d := range state.Devices {
		key := canvasDeviceKey{owner, d.ID}
		h := account.heartbeats[key]
		h.durable = d.LastSeen
		if d.LastSeen.After(h.seen) {
			h.seen = d.LastSeen
		}
		account.heartbeats[key] = h
	}
	return nil
}

type canvasAuthSnapshotKey struct{}
type canvasAuthSnapshot struct {
	owner             int64
	device, tokenHash string
	state             domain.CanvasVideoState
	version           uint64
	used              bool
}

func (s *service) cacheCanvasAuth(ctx context.Context, token string, owner int64, device string, state domain.CanvasVideoState) context.Context {
	return context.WithValue(ctx, canvasAuthSnapshotKey{}, &canvasAuthSnapshot{owner: owner, device: device, tokenHash: browserHash(token), state: state, version: s.canvasVideos.Version(owner)})
}

// 工作流锁等待期间如发生任何持久写入，必须重新鉴权，不复用过期快照。
func (s *service) cachedCanvasAuth(ctx context.Context, token string) (int64, string, domain.CanvasVideoState, bool) {
	value, _ := ctx.Value(canvasAuthSnapshotKey{}).(*canvasAuthSnapshot)
	if value == nil || value.used || s.canvasVideos == nil || value.version != s.canvasVideos.Version(value.owner) || !browserSame(value.tokenHash, browserHash(token)) {
		return 0, "", domain.CanvasVideoState{}, false
	}
	value.used = true
	return value.owner, value.device, value.state, true
}
