package billing

import (
	"context"
	"github.com/jackc/pgx/v5/pgxpool"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

type Module struct{ svc *service }

func New(root string, pool *pgxpool.Pool, money Money, inventory Inventory, logger *slog.Logger) (*Module, error) {
	dir := filepath.Join(root, "billing")
	if pool == nil {
		if e := os.MkdirAll(dir, 0700); e != nil {
			return nil, e
		}
	}
	m := &Module{svc: &service{repo: &repository{root: dir, pool: pool}, money: money, inventory: inventory, logger: logger}}
	if _, e := m.svc.Migrate(context.Background()); e != nil {
		return nil, e
	}
	return m, nil
}
func (m *Module) Service() Service                  { return m.svc }
func (m *Module) RegisterRoutes(mux *http.ServeMux) { h := handler{s: m.svc}; h.register(mux) }

// StartRecovery 只重放已持久化的本地钱包动作，绝不重发上游请求。
func (m *Module) StartRecovery(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				run, cancel := context.WithTimeout(ctx, 10*time.Second)
				err := m.svc.Replay(run)
				cancel()
				if err != nil && ctx.Err() == nil {
					m.svc.logger.Error("计费本地动作仍待核对", "error", err)
				}
			}
		}
	}()
}
