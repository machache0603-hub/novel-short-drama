package remote

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"testing"
	"time"

	"backend/internal/pkg/ctxutil"
)

func TestCleanRemotePath(t *testing.T) {
	cases := map[string]string{
		"/home/u/a.md": "/home/u/a.md",
		"home/u":       "/home/u",
		"/home//u/./a": "/home/u/a",
		"/":            "/",
	}
	for in, want := range cases {
		got, err := cleanRemotePath(in)
		if err != nil || got != want {
			t.Fatalf("cleanRemotePath(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := cleanRemotePath("/home/../etc/passwd"); !errors.Is(err, ErrPath) {
		t.Fatal("路径逃逸应被拒绝")
	}
	if _, err := cleanRemotePath("  "); !errors.Is(err, ErrPath) {
		t.Fatal("空路径应被拒绝")
	}
}

func TestConnectValidation(t *testing.T) {
	svc := newService(testLogger())
	ctx := context.Background()
	bad := []ConnectReq{
		{},
		{Host: "1.2.3.4"},
		{Host: "1.2.3.4", User: "root"}, // 既无密码也无私钥
		{User: "root", Password: "x"},   // 无地址
		{Host: "1.2.3.4", Port: 65536, User: "root", Password: "x"},
	}
	for _, req := range bad {
		if _, err := svc.Connect(ctx, req); !errors.Is(err, ErrInvalidReq) {
			t.Fatalf("缺字段应返回 ErrInvalidReq: %+v → %v", req, err)
		}
	}
}

func TestRemoteSSRFAddressGuard(t *testing.T) {
	blocked := []string{"127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.0.1", "203.0.113.1", "::1"}
	for _, raw := range blocked {
		if isPublicRemoteIP(net.ParseIP(raw)) {
			t.Errorf("SSRF 特殊地址不应放行: %s", raw)
		}
	}
	if !isPublicRemoteIP(net.ParseIP("8.8.8.8")) {
		t.Fatal("正常公网地址应放行")
	}
}

func TestSessionNotFound(t *testing.T) {
	svc := newService(testLogger())
	ctx := context.Background()
	if _, err := svc.Status(ctx, "rs_nonexistent"); !errors.Is(err, ErrSession) {
		t.Fatalf("未知会话应返回 ErrSession,得到 %v", err)
	}
	if _, err := svc.List(ctx, "rs_nonexistent", "/tmp"); !errors.Is(err, ErrSession) {
		t.Fatalf("未知会话应返回 ErrSession,得到 %v", err)
	}
}

func TestRemoteSessionOwnerIsolation(t *testing.T) {
	svc := newService(testLogger())
	svc.sessions["rs_owned"] = &session{ownerID: 1, lastUsed: time.Now()}
	owner := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1, Role: "user"})
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"})
	if _, err := svc.get(owner, "rs_owned"); err != nil {
		t.Fatalf("会话所有者应可访问: %v", err)
	}
	if _, err := svc.get(other, "rs_owned"); !errors.Is(err, ErrSession) {
		t.Fatalf("其他用户不得访问远程会话: %v", err)
	}
}

func TestSweepExpiredSessions(t *testing.T) {
	svc := newService(testLogger())
	now := time.Now()
	svc.sessions["rs_expired"] = &session{lastUsed: now.Add(-sessionIdle - time.Second)}
	svc.sessions["rs_fresh"] = &session{lastUsed: now}
	svc.sweepLocked(now)
	if _, ok := svc.sessions["rs_expired"]; ok {
		t.Fatal("过期会话应被定时清理")
	}
	if _, ok := svc.sessions["rs_fresh"]; !ok {
		t.Fatal("未过期会话不应被清理")
	}
}

func TestIsTextFile(t *testing.T) {
	if !isTextFile("笔记.MD") || !isTextFile("a.txt") {
		t.Fatal("应识别为文本文件")
	}
	if isTextFile("图.png") || isTextFile("视频.mp4") {
		t.Fatal("媒体文件不应识别为文本")
	}
}

func testLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
