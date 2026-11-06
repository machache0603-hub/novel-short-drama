package workflowhttp

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	response "backend/internal/modules/workflow/http/publicresponse"
	"backend/internal/pkg/errs"
)

func (h *Handler) runEvents(w http.ResponseWriter, r *http.Request) {
	workflow, run := r.PathValue("id"), r.PathValue("runId")
	since, e1 := strconv.ParseUint(r.URL.Query().Get("since"), 10, 64)
	offset, e2 := strconv.Atoi(r.URL.Query().Get("offset"))
	if !strings.HasPrefix(run, "br_") || e1 != nil || e2 != nil || offset < 0 {
		response.Error(w, errs.InvalidParam(60001, "无效的实时状态请求"))
		return
	}
	updates, cancel, err := h.svc.WatchBrowserRun(r.Context(), workflow, run)
	if err != nil {
		response.Error(w, err)
		return
	}
	defer cancel()
	dto, err := h.svc.RunUpdates(r.Context(), workflow, run, since, offset)
	if err != nil {
		response.Error(w, err)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	controller := http.NewResponseController(w)
	write := func(event string, data []byte) bool {
		_ = controller.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, data); err != nil {
			return false
		}
		if controller.Flush() != nil {
			return false
		}
		// Bound each write, not the idle gap between heartbeats. An expired
		// HTTP/2 write deadline cannot be extended by the next heartbeat.
		_ = controller.SetWriteDeadline(time.Time{})
		return true
	}
	// Periodic reconnect rechecks the website session. Heartbeats keep proxies
	// responsive without querying state or sending empty snapshots every second.
	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()
	lifetime := time.NewTimer(90 * time.Second)
	defer lifetime.Stop()
	sendUpdate := func() bool {
		if dto.Reset || dto.Version != since {
			data, err := json.Marshal(response.RunUpdate(dto))
			if err != nil || !write("run", data) {
				return false
			}
			since, offset = dto.Version, dto.LogOffset
		}
		return true
	}
	if !write("ping", []byte("{}")) || !sendUpdate() {
		return
	}
	for {
		if dto.Status != "running" {
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-lifetime.C:
			return
		case <-heartbeat.C:
			if !write("ping", []byte("{}")) {
				return
			}
		case <-updates:
			var err error
			dto, err = h.svc.RunUpdates(r.Context(), workflow, run, since, offset)
			if err != nil || !sendUpdate() {
				return
			}
		}
	}
}
