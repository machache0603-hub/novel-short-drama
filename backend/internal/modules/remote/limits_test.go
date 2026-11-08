package remote

import (
	"log/slog"
	"sync"
	"sync/atomic"
	"testing"
)

func TestSSHLimitCountsConcurrentHandshakesPerOwner(t *testing.T) {
	s := newService(slog.New(slog.DiscardHandler))
	var wg sync.WaitGroup
	var accepted atomic.Int32
	for range 30 {
		wg.Go(func() {
			if s.reserveConnection(1) {
				accepted.Add(1)
			}
		})
	}
	wg.Wait()
	if accepted.Load() != 3 {
		t.Fatal(accepted.Load())
	}
	if !s.reserveConnection(2) {
		t.Fatal("other user blocked")
	}
	s.releaseConnection(1)
	if !s.reserveConnection(1) {
		t.Fatal("failed handshake slot not reusable")
	}
}
