// Package wallet manages exact-decimal user balances and audited adjustments.
package wallet

import (
	"context"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"path/filepath"
	"time"
)

type Module struct {
	svc *service
	// 余额推送：本进程订阅者、跨进程通知所用的连接池与进程标识、待发通知队列。
	hub    *balanceHub
	pool   *pgxpool.Pool
	origin string
	notify chan []int64
	// 推送连接的最长时长与变动合并窗口（测试可缩短）。
	eventLifetime, eventSettle time.Duration
}

// Balances implements admin.BalanceReader without importing the admin module.
func (m *Module) Balances(ctx context.Context, ids []int64) (map[int64]string, error) {
	return m.svc.balances(ctx, ids)
}

// AvailableBalance 为消费者返回可用余额，不改变任何预留、结算或退款流程。
func (m *Module) AvailableBalance(ctx context.Context, id int64) (string, error) {
	dto, err := m.svc.get(ctx, id)
	return dto.Available, err
}

func New(root string, pool *pgxpool.Pool, exists func(context.Context, int64) error, resumable ...func(int64, string) bool) (*Module, error) {
	r, err := newStore(context.Background(), filepath.Join(root, "wallets.json"), pool)
	if err != nil {
		return nil, err
	}
	m := &Module{svc: &service{repo: r, userExists: exists}, hub: newBalanceHub(), pool: pool, origin: newOrigin(), notify: make(chan []int64, 256), eventLifetime: 90 * time.Second, eventSettle: 300 * time.Millisecond}
	r.changed = m.changed
	if err = m.MarkInterrupted(context.Background(), resumable...); err != nil {
		return nil, err
	}
	return m, nil
}
func (m *Module) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/wallet", m.get)
	mux.HandleFunc("GET /api/wallet/events", m.events)
	mux.HandleFunc("POST /api/wallet/redeem", m.redeem)
	mux.HandleFunc("GET /api/admin/wallet/codes", m.codes)
	mux.HandleFunc("POST /api/admin/wallet/codes", m.createCodes)
	mux.HandleFunc("DELETE /api/admin/wallet/codes/{codeID}", m.disableCode)
	mux.HandleFunc("GET /api/admin/users/{id}/wallet", m.get)
	mux.HandleFunc("POST /api/admin/users/{id}/wallet", m.adjust)
	mux.HandleFunc("POST /api/admin/users/{id}/wallet/charges/{chargeID}", m.reconcile)
}
