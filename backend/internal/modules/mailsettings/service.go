package mailsettings

import (
	"backend/internal/pkg/errs"
	"backend/internal/pkg/mailer"
	"net/mail"
	"strconv"
	"strings"
	"sync"
)

type service struct {
	mu    sync.RWMutex
	repo  repository
	value settings
}

func (s *service) dto() DTO {
	s.mu.RLock()
	defer s.mu.RUnlock()
	c := s.value.Config
	return DTO{s.value.Enabled, c.Host, c.Port, c.User, c.FromName, c.Pass != ""}
}
func (s *service) update(r Update) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if r.Enabled == nil {
		return errs.InvalidParam(130001, "请选择是否启用邮件发送")
	}
	c := mailer.Config{Host: strings.TrimSpace(r.Host), Port: strings.TrimSpace(r.Port), User: strings.TrimSpace(r.User), FromName: strings.TrimSpace(r.FromName), Pass: r.Password}
	if len(c.Host) > 253 || len(c.User) > 254 || len(c.FromName) > 100 || len(c.Pass) > 1024 || strings.ContainsAny(c.Host+c.Port+c.User+c.FromName, "\r\n") {
		return errs.InvalidParam(130001, "邮件配置格式不正确")
	}
	if c.Pass == "" {
		if c.Host != s.value.Config.Host || c.User != s.value.Config.User {
			if *r.Enabled {
				return errs.InvalidParam(130001, "更换服务器或发件邮箱时，请重新填写授权码")
			}
		} else {
			c.Pass = s.value.Config.Pass
		}
	}
	if *r.Enabled {
		port, err := strconv.Atoi(c.Port)
		addr, emailErr := mail.ParseAddress(c.User)
		if c.Host == "" || strings.ContainsAny(c.Host, " /:@\\\t") || err != nil || port < 1 || port > 65535 || emailErr != nil || addr.Address != c.User || c.Pass == "" {
			return errs.InvalidParam(130001, "请填写有效的 SMTP 地址、端口、发件邮箱和授权码")
		}
	}
	next := settings{Enabled: *r.Enabled, Config: c}
	if err := s.repo.save(next); err != nil {
		return errs.Internal(130002, "邮件配置保存失败，请检查服务端存储权限")
	}
	s.value = next
	return nil
}
