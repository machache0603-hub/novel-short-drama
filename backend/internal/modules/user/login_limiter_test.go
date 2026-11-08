package user

import (
	"testing"
	"time"
)

func TestLoginLimiterBlocksAndRecovers(t *testing.T) {
	limiter := newLoginLimiter()
	now := time.Now()
	limiter.now = func() time.Time { return now }
	for range accountFailLimit {
		if !limiter.allow("user@example.com", "127.0.0.1") {
			t.Fatal("达到阈值前应允许尝试")
		}
		limiter.failure("user@example.com", "127.0.0.1")
	}
	if limiter.allow("user@example.com", "127.0.0.1") {
		t.Fatal("连续失败后应临时阻止登录")
	}
	now = now.Add(loginBlock + time.Second)
	if !limiter.allow("user@example.com", "127.0.0.1") {
		t.Fatal("封禁到期后应允许重试")
	}
}

func TestLoginLimiterSuccessClearsAccountFailures(t *testing.T) {
	limiter := newLoginLimiter()
	for range accountFailLimit - 1 {
		limiter.failure("user@example.com", "127.0.0.1")
	}
	limiter.success("user@example.com", "127.0.0.1")
	if !limiter.allow("user@example.com", "127.0.0.1") {
		t.Fatal("成功登录应清除账号维度的失败记录")
	}
}
