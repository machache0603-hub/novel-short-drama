package videoapi

import (
	"context"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const maxPending = 512
const maxOwnerPending = 64
const workerCount = 64
const maxOwnerActiveKeys = 20

type work struct {
	id       string
	prepared Prepared
}
type Module struct {
	repo      *repository
	engine    Engine
	users     UserChecker
	assets    Assets
	logger    *slog.Logger
	mu        sync.Mutex
	submitMu  sync.Mutex
	ctx       context.Context
	cancel    context.CancelFunc
	accepting bool
	queue     chan work
	wg        sync.WaitGroup
	uploads   chan struct{}
	rateMu    sync.Mutex
	rates     map[string]rateWindow
}

func New(dataDir string, pool *pgxpool.Pool, engine Engine, users UserChecker, assets Assets, logger *slog.Logger) (*Module, error) {
	r, err := newRepository(dataDir, pool)
	if err != nil {
		return nil, err
	}
	if logger == nil {
		logger = slog.Default()
	}
	m := &Module{repo: r, engine: engine, users: users, assets: assets, logger: logger,
		queue: make(chan work, maxPending), uploads: make(chan struct{}, 2), rates: map[string]rateWindow{}}
	// A task may already exist upstream after process loss. Never POST it again.
	if err := m.repo.access(context.Background(), true, func(s *state) error {
		for id, task := range s.Tasks {
			if isPending(task.Status) {
				task.Status = "interrupted"
				task.CompletedAt = time.Now().Unix()
				task.Error = &TaskError{Code: "processing_interrupted", Message: "服务重启中断了本站等待；上游可能仍在处理，请联系管理员核对原任务，不要重复提交。"}
				s.Tasks[id] = task
			}
		}
		return nil
	}); err != nil {
		r.close()
		return nil, err
	}
	return m, nil
}

func (m *Module) Start(ctx context.Context) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.ctx != nil {
		return
	}
	m.ctx, m.cancel = context.WithCancel(ctx)
	m.accepting = true
	for i := 0; i < workerCount; i++ {
		m.wg.Add(1)
		go m.worker()
	}
}

func (m *Module) Close(ctx context.Context) error {
	m.mu.Lock()
	m.accepting = false
	if m.cancel != nil {
		m.cancel()
	}
	m.mu.Unlock()
	done := make(chan struct{})
	go func() { m.wg.Wait(); close(done) }()
	select {
	case <-done:
		m.repo.close()
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (m *Module) RegisterRoutes(publicMux, adminProtectedMux *http.ServeMux) {
	publicMux.HandleFunc("GET /v1/openapi.json", serveOpenAPI)
	publicMux.Handle("GET /v1/models", m.authenticate(http.HandlerFunc(m.listModels)))
	publicMux.Handle("POST /v1/videos", m.authenticate(http.HandlerFunc(m.submit)))
	publicMux.Handle("GET /v1/videos/{id}", m.authenticate(http.HandlerFunc(m.getTask)))
	publicMux.Handle("GET /v1/videos/{id}/content", m.authenticate(http.HandlerFunc(m.content)))
	publicMux.Handle("POST /v1/uploads", m.authenticate(http.HandlerFunc(m.upload)))
	adminProtectedMux.HandleFunc("GET /api/admin/video-api/models", m.adminModels)
	adminProtectedMux.HandleFunc("POST /api/admin/video-api/models/sync", m.adminSync)
	adminProtectedMux.HandleFunc("POST /api/admin/video-api/models", m.adminCreateAlias)
	adminProtectedMux.HandleFunc("PUT /api/admin/video-api/models/{id}", m.adminUpdateAlias)
	adminProtectedMux.HandleFunc("GET /api/admin/video-api/keys", m.adminKeys)
	adminProtectedMux.HandleFunc("POST /api/admin/video-api/keys", m.adminCreateKey)
	adminProtectedMux.HandleFunc("DELETE /api/admin/video-api/keys/{id}", m.adminRevokeKey)
}

// RegisterUserRoutes is mounted behind the application's session RequireAuth
// middleware, independently of the public API's Bearer-key authentication.
func (m *Module) RegisterUserRoutes(protectedMux *http.ServeMux) {
	protectedMux.Handle("GET /api/video-api/keys", m.userSession(http.HandlerFunc(m.userKeys)))
	protectedMux.Handle("POST /api/video-api/keys", m.userSession(http.HandlerFunc(m.userCreateKey)))
	protectedMux.Handle("DELETE /api/video-api/keys/{id}", m.userSession(http.HandlerFunc(m.userRevokeKey)))
	protectedMux.Handle("GET /api/video-api/models", m.userSession(http.HandlerFunc(m.userModels)))
}
