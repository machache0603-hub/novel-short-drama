package wallet

import (
	"backend/internal/pkg/response"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// 余额变动推送：钱包写入成功后发出“某用户余额已变”的信号，GET /api/wallet/events 据此推送最新余额。
// 信号只带用户编号，不带金额；推送只用于显示，提交前的余额检查仍以服务器预留为准。
// PostgreSQL 模式下，本进程的变动经数据库通知转给其他后端进程（发布切换时新旧进程会短暂并存），
// 其他进程的变动由监听连接收回。通知失败只记日志，不影响任何扣费、结算或退款。

const balanceChannel = "wallet_balance_changed"

type balanceHub struct {
	mu   sync.Mutex
	subs map[int64]map[chan struct{}]struct{}
}

func newBalanceHub() *balanceHub {
	return &balanceHub{subs: map[int64]map[chan struct{}]struct{}{}}
}

// subscribe 返回只保留一个待处理信号的通道；连续变动合并成一次。
func (h *balanceHub) subscribe(id int64) (<-chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	if h.subs[id] == nil {
		h.subs[id] = map[chan struct{}]struct{}{}
	}
	h.subs[id][ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		delete(h.subs[id], ch)
		if len(h.subs[id]) == 0 {
			delete(h.subs, id)
		}
		h.mu.Unlock()
	}
}

// publish 不阻塞：订阅者已有待处理信号时直接跳过。
func (h *balanceHub) publish(ids []int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, id := range ids {
		for ch := range h.subs[id] {
			select {
			case ch <- struct{}{}:
			default:
			}
		}
	}
}

func newOrigin() string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

// changed 在钱包事务提交成功后调用：通知本进程订阅者，并排队发给其他进程。
func (m *Module) changed(ids []int64) {
	users := []int64{}
	for _, id := range ids {
		if id > 0 && !slices.Contains(users, id) {
			users = append(users, id)
		}
	}
	if len(users) == 0 {
		return
	}
	m.hub.publish(users)
	if m.pool == nil {
		return
	}
	select {
	case m.notify <- users:
	default: // 队列满时放弃跨进程提示；本进程推送不受影响，其他进程在重连时取到最新余额。
	}
}

func joinIDs(ids []int64) string {
	parts := make([]string, len(ids))
	for i, id := range ids {
		parts[i] = strconv.FormatInt(id, 10)
	}
	return strings.Join(parts, ",")
}
func parseIDs(text string) []int64 {
	ids := []int64{}
	for _, part := range strings.Split(text, ",") {
		if id, err := strconv.ParseInt(part, 10, 64); err == nil && id > 0 {
			ids = append(ids, id)
		}
	}
	return ids
}

// StartChangeFeed 在 PostgreSQL 模式下启动跨进程转发；文件模式只有一个进程，无需启动。
func (m *Module) StartChangeFeed(ctx context.Context, logger *slog.Logger) {
	if m.pool == nil {
		return
	}
	go m.sendNotifications(ctx, logger)
	go m.listen(ctx, logger)
}

func (m *Module) sendNotifications(ctx context.Context, logger *slog.Logger) {
	for {
		select {
		case <-ctx.Done():
			return
		case ids := <-m.notify:
			c, cancel := context.WithTimeout(ctx, 3*time.Second)
			if _, err := m.pool.Exec(c, "SELECT pg_notify($1, $2)", balanceChannel, m.origin+":"+joinIDs(ids)); err != nil && ctx.Err() == nil {
				logger.Warn("wallet balance notify failed", slog.Any("error", err))
			}
			cancel()
		}
	}
}

func (m *Module) listen(ctx context.Context, logger *slog.Logger) {
	wait := time.Second
	for ctx.Err() == nil {
		listened, err := m.listenOnce(ctx)
		if ctx.Err() != nil {
			return
		}
		if listened {
			wait = time.Second
		}
		logger.Warn("wallet balance listener reconnecting", slog.Any("error", err), slog.Duration("after", wait))
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = min(wait*2, 30*time.Second)
	}
}

// listenOnce 占用一条专用连接监听；结束时关闭该连接，带 LISTEN 状态的连接不还回连接池。
func (m *Module) listenOnce(ctx context.Context) (bool, error) {
	conn, err := m.pool.Acquire(ctx)
	if err != nil {
		return false, err
	}
	defer conn.Release()
	defer func() { _ = conn.Conn().Close(context.Background()) }()
	if _, err = conn.Exec(ctx, "LISTEN "+balanceChannel); err != nil {
		return false, err
	}
	for {
		n, err := conn.Conn().WaitForNotification(ctx)
		if err != nil {
			return true, err
		}
		origin, list, ok := strings.Cut(n.Payload, ":")
		if !ok || origin == m.origin {
			continue
		}
		m.hub.publish(parseIDs(list))
	}
}

// events 推送当前登录用户的余额：连上先发一次，之后每次变动（短时间内合并）再发；
// 定时心跳保持代理连接，固定时长后断开让浏览器重连，借此重新核对登录状态。
func (m *Module) events(w http.ResponseWriter, r *http.Request) {
	id, ok := target(w, r)
	if !ok {
		return
	}
	changes, stop := m.hub.subscribe(id)
	defer stop()
	last, err := m.svc.balance(r.Context(), id)
	if err != nil {
		response.Error(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("X-Accel-Buffering", "no")
	controller := http.NewResponseController(w)
	write := func(text string) bool {
		_ = controller.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if _, err := fmt.Fprint(w, text); err != nil {
			return false
		}
		if controller.Flush() != nil {
			return false
		}
		_ = controller.SetWriteDeadline(time.Time{})
		return true
	}
	send := func(b BalanceDTO) bool {
		data, err := json.Marshal(b)
		return err == nil && write("event: balance\ndata: "+string(data)+"\n\n")
	}
	if !write("retry: 2000\n\n") || !send(last) {
		return
	}
	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()
	lifetime := time.NewTimer(m.eventLifetime)
	defer lifetime.Stop()
	var settle <-chan time.Time
	for {
		select {
		case <-r.Context().Done():
			return
		case <-lifetime.C:
			return
		case <-heartbeat.C:
			if !write("event: ping\ndata: {}\n\n") {
				return
			}
		case <-changes:
			if settle == nil {
				settle = time.After(m.eventSettle)
			}
		case <-settle:
			settle = nil
			next, err := m.svc.balance(r.Context(), id)
			if err != nil || next == last {
				continue // 暂时读不到时等下一次变动或重连再取
			}
			last = next
			if !send(next) {
				return
			}
		}
	}
}
