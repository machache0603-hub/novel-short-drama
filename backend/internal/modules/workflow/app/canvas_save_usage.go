package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"container/list"
	"context"
	"crypto/sha256"
	"fmt"
	"strings"
	"sync"
	"time"
)

const (
	canvasSaveUsageWindow = time.Minute
	canvasSaveUsageTTL    = 10 * time.Minute
	canvasSaveUsageLimit  = 4096
)

var canvasSaveUsageWindows = [...]time.Duration{time.Minute, 5 * time.Minute, 15 * time.Minute, time.Hour}

type canvasSaveUsageKey struct {
	userID     int64
	workflowID [32]byte // 不在限流缓存中保留客户端可能提交的长路径。
	reason     string
}

type canvasSaveUsageEntry struct {
	key                   canvasSaveUsageKey
	lastAttempt, lastSeen time.Time
	skipped               uint64
	level                 int
	position              *list.Element
}

type canvasSaveUsageReservation struct {
	entry   *canvasSaveUsageEntry
	skipped uint64
	at      time.Time
}

// 按最近访问顺序清理空闲键；窗口用于限流，TTL 用于有界保留未汇总次数。
// 状态只服务于保存校验审计，不参与保存、生成或钱包决策。
type canvasSaveUsageLimiter struct {
	mu      sync.Mutex
	entries map[canvasSaveUsageKey]*canvasSaveUsageEntry
	order   list.List
	now     func() time.Time
}

func (l *canvasSaveUsageLimiter) remove(entry *canvasSaveUsageEntry) {
	delete(l.entries, entry.key)
	l.order.Remove(entry.position)
}

func (l *canvasSaveUsageLimiter) take(key canvasSaveUsageKey) (canvasSaveUsageReservation, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if l.now != nil {
		now = l.now()
	}
	// 当前键空闲后重置退避，但把尚未写出的次数带到本次记录。
	entry := l.entries[key]
	idle := entry != nil && now.Sub(entry.lastSeen) >= canvasSaveUsageTTL
	if entry != nil {
		entry.lastSeen = now
		l.order.MoveToBack(entry.position)
	}
	for first := l.order.Front(); first != nil; first = l.order.Front() {
		entry := first.Value.(*canvasSaveUsageEntry)
		if now.Sub(entry.lastSeen) < canvasSaveUsageTTL {
			break
		}
		l.remove(entry)
	}
	if entry != nil {
		if !idle && now.Sub(entry.lastAttempt) < canvasSaveUsageWindows[entry.level] {
			entry.skipped = addSkipped(entry.skipped, 1)
			return canvasSaveUsageReservation{}, false
		}
		if idle {
			entry.level = 0
		} else if entry.level < len(canvasSaveUsageWindows)-1 {
			entry.level++
		}
	} else {
		if l.entries == nil {
			l.entries = make(map[canvasSaveUsageKey]*canvasSaveUsageEntry)
		}
		if len(l.entries) >= canvasSaveUsageLimit {
			l.remove(l.order.Front().Value.(*canvasSaveUsageEntry))
		}
		entry = &canvasSaveUsageEntry{key: key, lastSeen: now}
		entry.position = l.order.PushBack(entry)
		l.entries[key] = entry
	}
	reservation := canvasSaveUsageReservation{entry: entry, skipped: entry.skipped, at: now}
	entry.lastAttempt, entry.skipped = now, 0
	return reservation, true
}

func addSkipped(current, count uint64) uint64 {
	if ^uint64(0)-current < count {
		return ^uint64(0)
	}
	return current + count
}

// 写入失败保留未落盘的拒绝次数，但不解除窗口，避免磁盘故障时反复重试。
func (l *canvasSaveUsageLimiter) failed(reservation canvasSaveUsageReservation) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.entries[reservation.entry.key] == reservation.entry {
		reservation.entry.skipped = addSkipped(reservation.entry.skipped, addSkipped(reservation.skipped, 1))
	}
}

func (s *service) recordCanvasSaveRejection(ctx context.Context, workflowID string, saveErr error) {
	reason := domain.ImageInternalReason(saveErr)
	user, ok := ctxutil.CurrentUser(ctx)
	if reason == "" || s.usage == nil || !ok || user.ID <= 0 {
		return
	}
	key := canvasSaveUsageKey{userID: user.ID, workflowID: sha256.Sum256([]byte(workflowID)), reason: reason}
	reservation, allowed := s.canvasSaveUsage.take(key)
	if !allowed {
		return
	}
	at := reservation.at.UTC().Format(time.RFC3339Nano)
	trace := &usageTrace{s: s, r: domain.UsageRecord{
		ID: "ur_" + randHex(16), RequestID: ctxutil.RequestID(ctx), UserID: user.ID, UserName: user.Name,
		Kind: "workflow", Title: "画布图片版本校验", WorkflowID: workflowID, Status: "rejected",
		CreatedAt: at, FinishedAt: at, Error: saveErr.Error(), InternalReason: reason,
		Events: []domain.UsageEvent{{Time: at, Level: "info", Message: "画布保存未通过图片版本校验，未调用上游"}},
	}}
	if diagnostic := domain.ImageStateDiagnostic(saveErr); diagnostic != nil && diagnostic.NodeID != "" {
		nodeID := diagnostic.NodeID
		if len(nodeID) > 120 || strings.IndexFunc(nodeID, func(c rune) bool {
			return c != '_' && c != '-' && (c < '0' || c > '9') && (c < 'A' || c > 'Z') && (c < 'a' || c > 'z')
		}) >= 0 {
			nodeID = fmt.Sprintf("sha256:%x", sha256.Sum256([]byte(nodeID)))
		}
		trace.r.Events = append(trace.r.Events, domain.UsageEvent{Time: at, Level: "warn", Message: fmt.Sprintf("图片版本诊断：节点=%s；阶段=%s；历史数=%d；有当前版本=%t；命中历史=%t", nodeID, diagnostic.Stage, diagnostic.HistoryCount, diagnostic.HasCurrent, diagnostic.CurrentInHistory)})
	}
	if reservation.skipped > 0 {
		trace.r.Events = append(trace.r.Events, domain.UsageEvent{Time: at, Level: "warn", Message: fmt.Sprintf("期间另有 %d 次相同拒绝", reservation.skipped)})
	}
	trace.r.Events = append(trace.r.Events, domain.UsageEvent{Time: at, Level: "error", Message: saveErr.Error()})
	trace.loadSecrets()
	// 直接写终态，避免先建立 queued 记录以及后续写入失败留下假排队状态。
	if err := trace.persistLocked(); err != nil {
		s.canvasSaveUsage.failed(reservation)
	}
}
