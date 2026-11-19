package agent

import (
	"backend/internal/pkg/response"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

type handler struct{ s Service }

func decode(w http.ResponseWriter, r *http.Request, v any) error {
	return decodeLimit(w, r, v, 128<<10)
}

// decodeLimit 与 decode 相同，按接口放宽请求体上限（参考图匹配携带条目与候选的文字信息）。
func decodeLimit(w http.ResponseWriter, r *http.Request, v any, limit int64) error {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	d.DisallowUnknownFields()
	if d.Decode(v) != nil {
		return ErrInvalid
	}
	if err := d.Decode(&struct{}{}); err != io.EOF {
		return ErrInvalid
	}
	return nil
}
func (h handler) create(w http.ResponseWriter, r *http.Request) {
	var req CreateReq
	if err := decode(w, r, &req); err != nil {
		response.Error(w, err)
		return
	}
	v, e := h.s.Create(r.Context(), req)
	reply(w, v, e)
}
func (h handler) list(w http.ResponseWriter, r *http.Request) {
	v, e := h.s.List(r.Context(), r.URL.Query().Get("q"))
	reply(w, v, e)
}
func (h handler) rename(w http.ResponseWriter, r *http.Request) {
	var req RenameReq
	if e := decode(w, r, &req); e != nil {
		reply(w, nil, e)
		return
	}
	reply(w, nil, h.s.Rename(r.Context(), r.PathValue("id"), req))
}
func (h handler) undone(w http.ResponseWriter, r *http.Request) {
	var req UndoneReq
	if e := decode(w, r, &req); e != nil {
		reply(w, nil, e)
		return
	}
	reply(w, nil, h.s.MarkUndone(r.Context(), r.PathValue("id"), req))
}
func (h handler) get(w http.ResponseWriter, r *http.Request) {
	v, e := h.s.Get(r.Context(), r.PathValue("id"))
	reply(w, v, e)
}
func (h handler) remove(w http.ResponseWriter, r *http.Request) {
	reply(w, nil, h.s.Delete(r.Context(), r.PathValue("id")))
}
func (h handler) stop(w http.ResponseWriter, r *http.Request) {
	reply(w, nil, h.s.Stop(r.Context(), r.PathValue("id")))
}
func (h handler) toolResult(w http.ResponseWriter, r *http.Request) {
	var req ToolResultReq
	if e := decode(w, r, &req); e != nil {
		reply(w, nil, e)
		return
	}
	reply(w, nil, h.s.ToolResult(r.Context(), r.PathValue("id"), req))
}
func (h handler) catalog(w http.ResponseWriter, r *http.Request) {
	page := r.URL.Query().Get("page")
	if page == "" {
		page = "storyboard-flow"
	}
	mode := r.URL.Query().Get("mode")
	if mode == "" {
		mode = "ask"
	}
	v, e := h.s.Catalog(r.Context(), page, mode)
	reply(w, v, e)
}
func (h handler) settings(w http.ResponseWriter, r *http.Request) {
	v, e := h.s.Settings(r.Context())
	if e != nil {
		reply(w, nil, e)
		return
	}
	catalog, e := h.s.AdminCatalog(r.Context())
	reply(w, AdminSettingsDTO{Settings: v, Catalog: catalog}, e)
}
func (h handler) saveSettings(w http.ResponseWriter, r *http.Request) {
	var req SettingsDTO
	if e := decode(w, r, &req); e != nil {
		reply(w, nil, e)
		return
	}
	v, e := h.s.UpdateSettings(r.Context(), req)
	reply(w, v, e)
}
func reply(w http.ResponseWriter, v any, err error) {
	if err != nil {
		response.Error(w, err)
	} else {
		response.OK(w, v)
	}
}
func (h handler) send(w http.ResponseWriter, r *http.Request) {
	var req SendReq
	if e := decode(w, r, &req); e != nil {
		reply(w, nil, e)
		return
	}
	if _, e := userID(r.Context(), true); e != nil {
		reply(w, nil, e)
		return
	}
	if _, e := h.s.Get(r.Context(), r.PathValue("id")); e != nil {
		reply(w, nil, e)
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	events := make(chan EventDTO, 32)
	completed := make(chan error, 1)
	go func() {
		completed <- h.s.Run(ctx, r.PathValue("id"), req, func(ev EventDTO) {
			select {
			case events <- ev:
			case <-ctx.Done():
			}
		})
	}()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("X-Accel-Buffering", "no")
	controller := http.NewResponseController(w)
	_ = controller.SetWriteDeadline(time.Time{})
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	doneSent := false
	write := func(ev EventDTO) bool {
		data, e := json.Marshal(ev)
		if e != nil {
			return false
		}
		if ev.Type == "done" {
			doneSent = true
		}
		if _, e = fmt.Fprintf(w, "data: %s\n\n", data); e != nil {
			return false
		}
		return controller.Flush() == nil
	}
	for {
		select {
		case <-ctx.Done():
			return
		case ev := <-events:
			if !write(ev) {
				return
			}
		case e := <-completed:
			for {
				select {
				case ev := <-events:
					if !write(ev) {
						return
					}
				default:
					// 有结束事件时错误已随本轮发出；没有结束事件说明本次发送未被受理，消息也没有保存。
					if e != nil && !doneSent {
						write(EventDTO{Type: "rejected", Text: publicError(e), Code: publicCode(e)})
					}
					return
				}
			}
		case <-ticker.C:
			if _, e := io.WriteString(w, ": keepalive\n\n"); e != nil {
				return
			}
			if controller.Flush() != nil {
				return
			}
		}
	}
}

// match 参考图 AI 匹配：一次性请求，返回预选建议与本次费用；estimate 只报价，不预留。
func (h handler) match(w http.ResponseWriter, r *http.Request) {
	var req MatchReq
	if err := decodeLimit(w, r, &req, 512<<10); err != nil {
		reply(w, nil, err)
		return
	}
	v, e := h.s.MatchReferences(r.Context(), req)
	reply(w, v, e)
}
func (h handler) matchEstimate(w http.ResponseWriter, r *http.Request) {
	var req MatchReq
	if err := decodeLimit(w, r, &req, 512<<10); err != nil {
		reply(w, nil, err)
		return
	}
	v, e := h.s.EstimateMatch(r.Context(), req)
	reply(w, v, e)
}
