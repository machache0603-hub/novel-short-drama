package app

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
)

func TestCanvasRequestTimingRecordsOnlyClosedNumbers(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	_, id := canvasWorkflow(t, s, ctx, device)
	var output bytes.Buffer
	s.logger = slog.New(slog.NewJSONHandler(&output, nil))
	s.canvasTimingSequence.Store(15)
	if _, err := s.CanvasVideoJob(ctx, token, id); err != nil {
		t.Fatal(err)
	}
	var value map[string]any
	if err := json.Unmarshal(bytes.TrimSpace(output.Bytes()), &value); err != nil {
		t.Fatal(err, output.String())
	}
	if value["operation"] != "get_job" || value["read_count"] != float64(1) || value["job_count"] != float64(1) || value["state_bytes"].(float64) <= 0 {
		t.Fatal(value)
	}
	delete(value, "time")
	delete(value, "level")
	delete(value, "msg")
	delete(value, "operation")
	for key, number := range value {
		if _, ok := number.(float64); !ok {
			t.Fatalf("non-numeric field %s", key)
		}
	}
	if bytes.Contains(output.Bytes(), []byte(token)) || bytes.Contains(output.Bytes(), []byte(id)) {
		t.Fatal("identity leaked")
	}
}

func TestCanvasRequestTimingSlowRequestAlwaysRecorded(t *testing.T) {
	var output bytes.Buffer
	s := &service{logger: slog.New(slog.NewJSONHandler(&output, nil))}
	ctx, finish := s.traceCanvasRequest(context.Background(), "events")
	s.canvasAccount(1).mu.Lock()
	done := make(chan struct{})
	go func() { s.lockCanvasTimed(ctx, &s.canvasAccount(1).mu); s.canvasAccount(1).mu.Unlock(); close(done) }()
	time.Sleep(210 * time.Millisecond)
	s.canvasAccount(1).mu.Unlock()
	<-done
	finish()
	if output.Len() == 0 || domain.CanvasTiming(ctx).CanvasWaitNS.Load() <= 0 {
		t.Fatal("slow request missing")
	}
}
