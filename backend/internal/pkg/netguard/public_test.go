package netguard

import (
	"net"
	"testing"
)

func TestIsPublicIP(t *testing.T) {
	cases := map[string]bool{
		"8.8.8.8":              true,
		"2606:4700:4700::1111": true,
		"127.0.0.1":            false,
		"10.0.0.1":             false,
		"169.254.169.254":      false,
		"100.64.0.1":           false,
		"198.18.0.1":           false,
		"203.0.113.10":         false,
		"240.0.0.1":            false,
		"::1":                  false,
		"fc00::1":              false,
		"2001:db8::1":          false,
	}
	for raw, want := range cases {
		if got := IsPublicIP(net.ParseIP(raw)); got != want {
			t.Errorf("IsPublicIP(%s) = %v, want %v", raw, got, want)
		}
	}
	if IsPublicIP(nil) {
		t.Fatal("nil 地址不得视为公网")
	}
}
