// Package clientip resolves rate-limit identities only through trusted proxies.
package clientip

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strings"
)

type addressKey struct{}

var loopback = []netip.Prefix{netip.MustParsePrefix("127.0.0.0/8"), netip.MustParsePrefix("::1/128")}

func ParseTrusted(values []string) ([]netip.Prefix, error) {
	result := append([]netip.Prefix(nil), loopback...)
	for _, value := range values {
		if strings.TrimSpace(value) == "" {
			continue
		}
		prefix, err := netip.ParsePrefix(strings.TrimSpace(value))
		if err != nil || prefix.Bits() == 0 {
			return nil, fmt.Errorf("TRUSTED_PROXY_CIDRS 必须是明确的代理 CIDR，不能信任所有地址")
		}
		result = append(result, prefix.Masked())
	}
	return result, nil
}
func resolve(r *http.Request, trusted []netip.Prefix) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	peer, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	peer = peer.Unmap()
	for _, prefix := range trusted {
		if prefix.Contains(peer) {
			if ip, err := netip.ParseAddr(strings.TrimSpace(r.Header.Get("X-Real-IP"))); err == nil {
				return ip.Unmap().String()
			}
			break
		}
	}
	return peer.String()
}
func Address(r *http.Request) string {
	if value, ok := r.Context().Value(addressKey{}).(string); ok {
		return value
	}
	return resolve(r, loopback)
}
func Middleware(trusted []netip.Prefix) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), addressKey{}, resolve(r, trusted))))
		})
	}
}
