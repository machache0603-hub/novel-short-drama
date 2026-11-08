package config

import (
	"os"
	"path/filepath"
	"testing"
)

func writeEnvFile(t *testing.T, content string) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, ".env"), []byte(content), 0o644); err != nil {
		t.Fatalf("写入测试 .env 失败: %v", err)
	}
	t.Chdir(dir)
}

func TestLoadFromDotEnv(t *testing.T) {
	writeEnvFile(t, "# 注释行\nPORT=19999\nWORKSPACE_ROOT=\"./data\"\n\n无效行\n")
	t.Setenv("PORT", "")
	t.Setenv("WORKSPACE_ROOT", "")

	cfg := Load()
	if cfg.Port != "19999" {
		t.Fatalf("Port = %q, 应从 .env 读到 19999", cfg.Port)
	}
	if cfg.WorkspaceRoot != "./data" {
		t.Fatalf("WorkspaceRoot = %q, 应去掉引号读到 ./data", cfg.WorkspaceRoot)
	}
}

func TestEnvOverridesDotEnv(t *testing.T) {
	writeEnvFile(t, "PORT=19999\n")
	t.Setenv("PORT", "7777")

	cfg := Load()
	if cfg.Port != "7777" {
		t.Fatalf("Port = %q, 系统环境变量应优先于 .env", cfg.Port)
	}
}

func TestDefaultsWithoutDotEnv(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Setenv("PORT", "")
	t.Setenv("WORKSPACE_ROOT", "")

	cfg := Load()
	if cfg.Port != "8080" || cfg.WorkspaceRoot != "./workspace" {
		t.Fatalf("无 .env 时应使用默认值,得到 %+v", cfg)
	}
}

func TestVideoDNSConfig(t *testing.T) {
	writeEnvFile(t, "VIDEO_DNS_OVER_HTTPS=https://1.1.1.1/dns-query\n")
	t.Setenv("VIDEO_DNS_OVER_HTTPS", "")
	if Load().VideoDNSOverHTTPS != "https://1.1.1.1/dns-query" {
		t.Fatal("未加载根目录视频 DNS 配置")
	}
	t.Setenv("VIDEO_DNS_OVER_HTTPS", "https://8.8.8.8/resolve")
	if Load().VideoDNSOverHTTPS != "https://8.8.8.8/resolve" {
		t.Fatal("系统环境变量未优先")
	}
}

func TestAIMaxOutputTokensConfiguration(t *testing.T) {
	writeEnvFile(t, "")
	for _, tc := range []struct {
		value string
		want  int
	}{{"", 8192}, {"2048", 2048}, {"0", 8192}, {"65537", 8192}, {"bad", 8192}} {
		t.Setenv("AI_MAX_OUTPUT_TOKENS", tc.value)
		if got := Load().AIMaxOutputTokens; got != tc.want {
			t.Errorf("%q: %d want %d", tc.value, got, tc.want)
		}
	}
}
