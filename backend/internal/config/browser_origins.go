package config

import (
	"fmt"
	"net/url"
	"strings"
)

// Production must opt into a distinct administrator origin. Refuse a typo or
// an accidental same-origin deployment rather than silently weakening isolation.
func (c Config) ValidateBrowserOrigins() error {
	parse := func(raw string) (*url.URL, error) {
		u, err := url.Parse(raw)
		if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Path != "" || u.Scheme != "https" && u.Scheme != "http" {
			return nil, fmt.Errorf("浏览器来源必须为不含路径的 HTTP(S) Origin")
		}
		return u, nil
	}
	public, err := parse(c.PublicOrigin)
	if err != nil {
		return fmt.Errorf("PUBLIC_ORIGIN: %w", err)
	}
	if c.AdminOrigin == "" {
		if c.CookieSecure {
			return fmt.Errorf("生产环境必须配置独立 ADMIN_ORIGIN")
		}
		return nil
	}
	admin, err := parse(c.AdminOrigin)
	if err != nil {
		return fmt.Errorf("ADMIN_ORIGIN: %w", err)
	}
	if c.CookieSecure && (public.Scheme != "https" || admin.Scheme != "https" || strings.EqualFold(public.Hostname(), admin.Hostname())) {
		return fmt.Errorf("生产用户站与后台必须使用不同 HTTPS 主机名")
	}
	return nil
}
