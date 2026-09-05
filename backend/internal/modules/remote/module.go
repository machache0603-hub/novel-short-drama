// Package remote 远程 Linux 服务器接入模块:通过 SSH/SFTP 连接用户自有服务器,
// 浏览、在线编辑、上传下载、搜索其上的文件。连接会话在内存中管理(含凭证,不落库),
// 前端连接后拿到 session id,后续请求经 X-Remote-Session 头携带。
package remote

import (
	"log/slog"
	"net/http"
)

// Module 模块门面,模块对外的唯一入口。
type Module struct {
	svc *service
	h   *handler
}

// New 组装 remote 模块。
func New(logger *slog.Logger, configs ...Config) *Module {
	var cfg Config
	if len(configs) > 0 {
		cfg = configs[0]
	}
	svc := newService(logger, cfg)
	svc.startJanitor()
	return &Module{svc: svc, h: &handler{svc: svc, uploadGate: make(chan struct{}, 1)}}
}

// Service 暴露给其他模块的能力入口。
func (m *Module) Service() Service { return m.svc }

// RegisterRoutes 注册本模块全部路由。
func (m *Module) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/remote/connect", m.h.connect)
	mux.HandleFunc("GET /api/remote/status", m.h.status)
	mux.HandleFunc("POST /api/remote/disconnect", m.h.disconnect)
	mux.HandleFunc("GET /api/remote/list", m.h.list)
	mux.HandleFunc("GET /api/remote/file", m.h.readFile)
	mux.HandleFunc("GET /api/remote/raw", m.h.raw)
	mux.HandleFunc("PUT /api/remote/file", m.h.write)
	mux.HandleFunc("POST /api/remote/mkdir", m.h.mkdir)
	mux.HandleFunc("POST /api/remote/rename", m.h.rename)
	mux.HandleFunc("POST /api/remote/copy", m.h.copy)
	mux.HandleFunc("DELETE /api/remote/entry", m.h.remove)
	mux.HandleFunc("POST /api/remote/upload", m.h.upload)
	mux.HandleFunc("GET /api/remote/search", m.h.search)
}
