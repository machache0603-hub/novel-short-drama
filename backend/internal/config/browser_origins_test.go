package config

import "testing"

func TestProductionRequiresDistinctHTTPSAdminOrigin(t *testing.T) {
	for _, tc := range []struct {
		public, admin string
		secure, valid bool
	}{
		{"https://app.test", "https://admin.app.test", true, true},
		{"https://app.test", "", true, false},
		{"https://app.test", "https://app.test:8443", true, false},
		{"https://app.test", "http://admin.app.test", true, false},
		{"https://app.test", "https://admin.app.test/path", true, false},
		{"https://app.test", "https://user:pass@admin.app.test", true, false},
		{"https://app.test", "https://admin.app.test?x=y", true, false},
		{"http://localhost:5173", "http://localhost:5174", false, true},
	} {
		c := Config{PublicOrigin: tc.public, AdminOrigin: tc.admin, CookieSecure: tc.secure}
		if err := c.ValidateBrowserOrigins(); (err == nil) != tc.valid {
			t.Errorf("%+v: %v", tc, err)
		}
	}
}
