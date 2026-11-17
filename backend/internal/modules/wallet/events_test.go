package wallet

import (
	"backend/internal/pkg/ctxutil"
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func adjustReq(i int, amount string) AdjustReq {
	return AdjustReq{amount, "测试充值", fmt.Sprintf("request_%09d", i)}
}
func signalled(ch <-chan struct{}, wait time.Duration) bool {
	select {
	case <-ch:
		return true
	case <-time.After(wait):
		return false
	}
}

// 只有提交成功的变动发信号；失败回滚不发，其他用户的变动不会发给本用户。
func TestBalanceSignalOnlyAfterCommit(t *testing.T) {
	m, ctx := fixture(t)
	changes, stop := m.hub.subscribe(1)
	defer stop()
	if _, err := m.svc.adjust(ctx, 1, adjustReq(1, "2")); err != nil {
		t.Fatal(err)
	}
	if !signalled(changes, time.Second) {
		t.Fatal("committed change not signalled")
	}
	failed := errors.New("rollback")
	if err := m.svc.repo.transact(ctx, []int64{1}, func(map[int64]account) error { return failed }); !errors.Is(err, failed) {
		t.Fatal(err)
	}
	if _, err := m.svc.adjust(ctx, 2, adjustReq(2, "3")); err != nil {
		t.Fatal(err)
	}
	if signalled(changes, 50*time.Millisecond) {
		t.Fatal("rollback or another user's change was signalled")
	}
	if len(m.notify) != 0 {
		t.Fatal("file mode must not queue cross-process notifications")
	}
	// 连续多次变动只保留一个待处理信号，由推送端合并读取。
	for i := 3; i < 6; i++ {
		_, _ = m.svc.adjust(ctx, 1, adjustReq(i, "1"))
	}
	if !signalled(changes, time.Second) || signalled(changes, 20*time.Millisecond) {
		t.Fatal("signals should coalesce into one pending notice")
	}
}

type sseReader struct {
	t     *testing.T
	lines chan string
}

func openEvents(t *testing.T, url string) (*sseReader, func()) {
	t.Helper()
	res, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") || res.Header.Get("Cache-Control") != "no-store" {
		t.Fatal(res.StatusCode, res.Header)
	}
	r := &sseReader{t: t, lines: make(chan string, 64)}
	go func() {
		defer close(r.lines)
		scanner := bufio.NewScanner(res.Body)
		for scanner.Scan() {
			r.lines <- scanner.Text()
		}
	}()
	return r, func() { _ = res.Body.Close() }
}

// next 返回下一个指定事件的数据行；超时返回空串，连接结束返回 "EOF"。
func (r *sseReader) next(event string, wait time.Duration) string {
	deadline := time.After(wait)
	current := ""
	for {
		select {
		case line, ok := <-r.lines:
			if !ok {
				return "EOF"
			}
			if strings.HasPrefix(line, "event: ") {
				current = strings.TrimPrefix(line, "event: ")
			}
			if strings.HasPrefix(line, "data: ") && current == event {
				return strings.TrimPrefix(line, "data: ")
			}
		case <-deadline:
			return ""
		}
	}
}

// 连上先推当前余额，变动后推新余额（合并窗口内的多次变动只推一次），到达时长后断开；未登录拒绝。
func TestBalanceEventsStream(t *testing.T) {
	m, admin := fixture(t)
	m.eventSettle = 20 * time.Millisecond
	mux := http.NewServeMux()
	m.RegisterRoutes(mux)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("anon") == "" {
			r = r.WithContext(ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: 1, Role: "user"}))
		}
		mux.ServeHTTP(w, r)
	}))
	defer server.Close()
	if res, err := http.Get(server.URL + "/api/wallet/events?anon=1"); err != nil || res.StatusCode != 401 {
		t.Fatal("anonymous stream", err)
	}
	stream, closeStream := openEvents(t, server.URL+"/api/wallet/events")
	defer closeStream()
	if first := stream.next("balance", time.Second); !strings.Contains(first, `"available":"0.000000"`) || strings.Contains(first, "entries") {
		t.Fatal("initial snapshot", first)
	}
	if _, err := m.svc.adjust(admin, 2, adjustReq(10, "5")); err != nil {
		t.Fatal(err)
	}
	if other := stream.next("balance", 150*time.Millisecond); other != "" {
		t.Fatal("received another user's balance", other)
	}
	for i := 11; i < 14; i++ {
		if _, err := m.svc.adjust(admin, 1, adjustReq(i, "1")); err != nil {
			t.Fatal(err)
		}
	}
	got := stream.next("balance", 2*time.Second)
	for got != "" && !strings.Contains(got, `"available":"3.000000"`) {
		got = stream.next("balance", 2*time.Second)
	}
	if !strings.Contains(got, `"balance":"3.000000"`) || !strings.Contains(got, `"currency":"CNY"`) {
		t.Fatal("updated balance", got)
	}
	// 另起一个连接时长很短的模块，验证到时断开（不在已有服务运行中改字段）。
	brief, _ := fixture(t)
	brief.eventLifetime = 100 * time.Millisecond
	briefMux := http.NewServeMux()
	brief.RegisterRoutes(briefMux)
	briefServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		briefMux.ServeHTTP(w, r.WithContext(ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: 1, Role: "user"})))
	}))
	defer briefServer.Close()
	short, closeShort := openEvents(t, briefServer.URL+"/api/wallet/events")
	defer closeShort()
	if short.next("balance", time.Second) == "" || short.next("never", 2*time.Second) != "EOF" {
		t.Fatal("stream should close after its lifetime so the browser reconnects")
	}
}

// 两个进程共用数据库：一方的变动经数据库通知推到另一方。需要隔离的 PostgreSQL。
func TestBalanceChangesCrossProcesses(t *testing.T) {
	_, pool := pgWalletStore(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	exists := func(context.Context, int64) error { return nil }
	first, err := New(t.TempDir(), pool, exists)
	if err != nil {
		t.Fatal(err)
	}
	second, err := New(t.TempDir(), pool, exists)
	if err != nil {
		t.Fatal(err)
	}
	first.StartChangeFeed(ctx, logger)
	second.StartChangeFeed(ctx, logger)
	changes, stop := second.hub.subscribe(5)
	defer stop()
	admin := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 99, Role: "admin"})
	deadline := time.Now().Add(10 * time.Second)
	for i := 0; ; i++ {
		// 监听连接建立前发出的通知会丢失，重试到对方收到为止。
		if _, err = first.svc.adjust(admin, 5, adjustReq(100+i, "1")); err != nil {
			t.Fatal(err)
		}
		if signalled(changes, 300*time.Millisecond) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("other process did not receive the balance change")
		}
	}
	snapshot, err := second.svc.balance(context.Background(), 5)
	if err != nil || snapshot.Available == "0.000000" {
		t.Fatal(snapshot, err)
	}
}
