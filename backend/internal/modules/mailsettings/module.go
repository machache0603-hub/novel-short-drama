// Package mailsettings 管理平台邮件配置；密钥仅在服务端保存，更新即时生效。
package mailsettings

import (
	"backend/internal/pkg/mailer"
	"errors"
	"net/http"
	"os"
	"path/filepath"
)

type Module struct{ svc *service }

func New(root string, fallback mailer.Config) (*Module, error) {
	r := repository{filepath.Join(root, "smtp-settings.json")}
	value, err := r.load()
	if errors.Is(err, os.ErrNotExist) {
		value = settings{Enabled: fallback.Host != "" && fallback.User != "" && fallback.Pass != "", Config: fallback}
	} else if err != nil {
		return nil, err
	}
	return &Module{svc: &service{repo: r, value: value}}, nil
}

// Current 返回发送请求开始时的配置快照，修改不会影响正在发送的请求。
func (m *Module) Current() (mailer.Config, bool) {
	m.svc.mu.RLock()
	defer m.svc.mu.RUnlock()
	return m.svc.value.Config, m.svc.value.Enabled
}
func (m *Module) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/admin/mail-settings", m.get)
	mux.HandleFunc("PUT /api/admin/mail-settings", m.put)
}
