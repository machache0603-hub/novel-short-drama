package models

import "strings"

// RedactDiagnostic 隐藏平台及当前用户的密钥，不向诊断调用方暴露原始凭据。
func (r *Registry) RedactDiagnostic(ownerID int64, message string) string {
	r.mu.Lock()
	defer r.mu.Unlock()
	remove := func(key string) {
		if key != "" {
			message = strings.ReplaceAll(message, key, "[已隐藏]")
		}
	}
	for _, p := range r.Platforms {
		remove(p.Key)
	}
	for _, p := range r.managed {
		remove(p.Key)
	}
	for _, p := range r.Users {
		if p.OwnerID == ownerID {
			remove(p.Key)
		}
	}
	return message
}
