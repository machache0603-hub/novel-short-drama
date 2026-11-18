package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

func (m *Module) registerUsageAdminRoutes(mux *http.ServeMux) {
	guard := func(w http.ResponseWriter, r *http.Request) bool {
		u, err := workflowUser(r.Context())
		if err != nil {
			response.Error(w, err)
			return false
		}
		if u.Role != "admin" {
			response.Error(w, errs.Forbidden(10003, "仅管理员可查看使用记录"))
			return false
		}
		if m.svc.usage == nil {
			response.Error(w, errs.ErrNotReady)
			return false
		}
		return true
	}
	// 历史 Messages 缓存输入计费核对（只读）。
	m.registerUsageAudit(mux, guard)
	mux.HandleFunc("GET /api/admin/usage-records/summary", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		f, err := parseUsageFilter(r)
		if err != nil {
			response.Error(w, err)
			return
		}
		out, err := m.svc.summarizeUsage(r.Context(), f, time.Now())
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, out)
	})
	mux.HandleFunc("GET /api/admin/usage-records", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		f, err := parseUsageFilter(r)
		if err != nil {
			response.Error(w, err)
			return
		}
		if err := m.svc.reconcileBrowserUsage(r.Context()); err != nil {
			response.Error(w, err)
			return
		}
		out, err := m.svc.usage.List(r.Context(), f)
		if err != nil {
			response.Error(w, err)
			return
		}
		if err = m.svc.attachDeliveryReviews(r.Context(), out.List); err != nil {
			response.Error(w, err)
			return
		}
		list := make([]usageRecordView, 0, len(out.List))
		now := time.Now()
		for _, record := range out.List {
			projectCanvasUsageEstimate(&record, now)
			list = append(list, usageRecordView{record, describeUsage(record)})
		}
		response.OK(w, struct {
			domain.UsagePage
			List []usageRecordView `json:"list"`
		}{UsagePage: out, List: list})
	})
	mux.HandleFunc("GET /api/admin/usage-records/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		if err := m.svc.reconcileBrowserUsage(r.Context()); err != nil {
			response.Error(w, err)
			return
		}
		out, err := m.svc.usage.Get(r.Context(), r.PathValue("id"))
		if errors.Is(err, repository.ErrUsageNotFound) {
			err = errs.NotFound(10004, "使用记录不存在")
		}
		if err != nil {
			response.Error(w, err)
			return
		}
		items := []domain.UsageRecord{out}
		if err = m.svc.attachCanvasUsage(r.Context(), &items[0]); err != nil {
			response.Error(w, err)
			return
		}
		if err = m.svc.attachDeliveryReviews(r.Context(), items); err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, usageRecordView{items[0], describeUsage(items[0])})
	})
	mux.HandleFunc("POST /api/admin/usage-records/{id}/image-delivery/{action}", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		if err := m.svc.reviewImageDelivery(r.Context(), r.PathValue("id"), r.PathValue("action")); err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, map[string]bool{"ok": true})
	})
}

func parseUsageFilter(r *http.Request) (domain.UsageFilter, error) {
	q := r.URL.Query()
	f := domain.UsageFilter{
		Query: strings.TrimSpace(q.Get("q")), Kind: q.Get("kind"), Status: q.Get("status"), From: q.Get("from"), To: q.Get("to"),
		Category: q.Get("category"), Model: strings.TrimSpace(q.Get("model")), Channel: q.Get("channel"),
		Page: 1, PageSize: 20,
	}
	bad := errs.InvalidParam(10001, "筛选条件不合法，请检查分类、模型、渠道、状态、用户 ID、日期和页码")
	if len([]rune(f.Query)) > 200 || len([]rune(f.Model)) > 256 ||
		!slices.Contains([]string{"", "text", "image", "video", "assist", "agent", "workflow"}, f.Kind) ||
		!slices.Contains([]string{"", "text", "image", "video", "system"}, f.Category) ||
		!slices.Contains([]string{"", "api", "db1", "db2", "db3", "db4", "unknown"}, f.Channel) ||
		!slices.Contains([]string{"", "queued", "running", "paused", "succeeded", "failed", "rejected", "cancelled", "interrupted", "skipped", "review_required"}, f.Status) {
		return f, bad
	}
	if period := q.Get("period"); period != "" {
		if f.From != "" || f.To != "" || period != "24h" && period != "30d" {
			return f, bad
		}
		now := time.Now().UTC()
		length := usageDay
		if period == "30d" {
			length = usageMonth
		}
		f.From, f.To = now.Add(-length).Format(time.RFC3339Nano), now.Format(time.RFC3339Nano)
	}
	for name, target := range map[string]*int{"page": &f.Page, "pageSize": &f.PageSize} {
		if q.Has(name) {
			n, err := strconv.Atoi(q.Get(name))
			if err != nil || n < 1 || n > 100000 {
				return f, bad
			}
			*target = n
		}
	}
	if f.PageSize > 100 {
		return f, bad
	}
	if q.Get("userId") != "" {
		id, err := strconv.ParseInt(q.Get("userId"), 10, 64)
		if err != nil || id <= 0 {
			return f, bad
		}
		f.UserID = id
	}
	var start, end time.Time
	if f.From != "" {
		t, err := time.Parse(time.RFC3339Nano, f.From)
		if err != nil {
			return f, bad
		}
		start = t
		f.From = t.UTC().Format(time.RFC3339Nano)
	}
	if f.To != "" {
		t, err := time.Parse(time.RFC3339Nano, f.To)
		if err != nil {
			return f, bad
		}
		end = t
		f.To = t.UTC().Format(time.RFC3339Nano)
	}
	if !start.IsZero() && !end.IsZero() && !start.Before(end) {
		return f, bad
	}
	return f, nil
}
