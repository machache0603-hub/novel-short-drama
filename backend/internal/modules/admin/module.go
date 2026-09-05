// Package admin 聚合管理后台的用户管理与全局统计接口。
package admin

import "net/http"

type Module struct {
	svc *service
	h   *handler
}

func New(users UserManager) *Module {
	svc := newService(users)
	return &Module{svc: svc, h: &handler{svc: svc}}
}

func (m *Module) Service() Service { return m.svc }

func (m *Module) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/admin/registration-settings", m.h.registrationSettings)
	mux.HandleFunc("PUT /api/admin/registration-settings", m.h.updateRegistrationSettings)
	mux.HandleFunc("GET /api/admin/stats", m.h.stats)
	mux.HandleFunc("GET /api/admin/stats/trend", m.h.trend)
	mux.HandleFunc("GET /api/admin/users", m.h.users)
	mux.HandleFunc("PUT /api/admin/users/{id}", m.h.updateUser)
}
