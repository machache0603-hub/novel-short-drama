package agent

import (
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"path/filepath"
	"time"
)

type Module struct{ svc *service }

func New(dataDir string, pool *pgxpool.Pool, engine Engine) (*Module, error) {
	if engine == nil {
		return nil, fmt.Errorf("agent engine is required")
	}
	registry := initialRegistry()
	registerCanvasRead(&registry)
	registerCanvasEdit(&registry)
	return &Module{svc: &service{repo: &repository{root: filepath.Join(dataDir, "agent"), pool: pool}, engine: engine, registry: registry, active: map[string]*activeRun{}, computeTimeout: 5 * time.Minute, toolTimeout: 10 * time.Minute}}, nil
}
func (m *Module) Service() Service { return m.svc }
func (m *Module) RegisterRoutes(mux *http.ServeMux) {
	h := handler{s: m.svc}
	mux.HandleFunc("POST /api/agent/threads", h.create)
	mux.HandleFunc("GET /api/agent/threads", h.list)
	mux.HandleFunc("GET /api/agent/threads/{id}", h.get)
	mux.HandleFunc("GET /api/agent/threads/{id}/billing", h.billing)
	mux.HandleFunc("DELETE /api/agent/threads/{id}", h.remove)
	mux.HandleFunc("PATCH /api/agent/threads/{id}", h.rename)
	mux.HandleFunc("POST /api/agent/threads/{id}/undone", h.undone)
	mux.HandleFunc("POST /api/agent/threads/{id}/messages", h.send)
	mux.HandleFunc("POST /api/agent/threads/{id}/tool-results", h.toolResult)
	mux.HandleFunc("POST /api/agent/threads/{id}/stop", h.stop)
	mux.HandleFunc("GET /api/agent/skills", h.catalog)
	mux.HandleFunc("POST /api/agent/reference-match", h.match)
	mux.HandleFunc("POST /api/agent/reference-match/estimate", h.matchEstimate)
	mux.HandleFunc("GET /api/admin/agent/settings", h.settings)
	mux.HandleFunc("PUT /api/admin/agent/settings", h.saveSettings)
}
