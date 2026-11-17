package billing

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/pagination"
	"backend/internal/pkg/rating"
	"backend/internal/pkg/response"
)

type handler struct{ s Service }

func admin(r *http.Request) error {
	u, ok := ctxutil.CurrentUser(r.Context())
	if !ok {
		return ErrUnauthorized
	}
	if u.Role != "admin" || ctxutil.IsReadOnly(r.Context()) {
		return ErrForbidden
	}
	return nil
}
func owner(r *http.Request) (int64, error) {
	u, ok := ctxutil.CurrentUser(r.Context())
	if !ok {
		return 0, ErrUnauthorized
	}
	if ctxutil.IsReadOnly(r.Context()) {
		return 0, ErrForbidden
	}
	return u.ID, nil
}
func body(w http.ResponseWriter, r *http.Request, out any) error {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256*1024))
	decoder.DisallowUnknownFields()
	if e := decoder.Decode(out); e != nil {
		return fmt.Errorf("计费请求格式无效: %w", ErrInvalid)
	}
	var tail any
	if decoder.Decode(&tail) != io.EOF {
		return ErrInvalid
	}
	return nil
}
func (h handler) register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/billing/references/{modelRef}", func(w http.ResponseWriter, r *http.Request) {
		if _, e := owner(r); e != nil {
			response.Error(w, e)
			return
		}
		out, e := h.s.PersonalReference(r.Context(), r.PathValue("modelRef"))
		if e != nil {
			response.Error(w, e)
			return
		}
		response.OK(w, out)
	})
	mux.HandleFunc("PUT /api/billing/references/{modelRef}", func(w http.ResponseWriter, r *http.Request) {
		if _, e := owner(r); e != nil {
			response.Error(w, e)
			return
		}
		var req PersonalPriceReq
		if e := body(w, r, &req); e != nil {
			response.Error(w, e)
			return
		}
		out, e := h.s.SavePersonalReference(r.Context(), r.PathValue("modelRef"), req)
		if e != nil {
			response.Error(w, e)
			return
		}
		response.OK(w, out)
	})
	mux.HandleFunc("DELETE /api/billing/references/{modelRef}", func(w http.ResponseWriter, r *http.Request) {
		if _, e := owner(r); e != nil {
			response.Error(w, e)
			return
		}
		if e := h.s.DeletePersonalReference(r.Context(), r.PathValue("modelRef"), r.URL.Query().Get("revision")); e != nil {
			response.Error(w, e)
			return
		}
		response.OK(w, nil)
	})
	mux.HandleFunc("GET /api/admin/billing/prices", func(w http.ResponseWriter, r *http.Request) {
		if e := admin(r); e != nil {
			response.Error(w, e)
			return
		}
		out, e := h.s.Prices(r.Context())
		if e != nil {
			response.Error(w, e)
			return
		}
		response.OK(w, out)
	})
	mux.HandleFunc("GET /api/admin/billing/prices/{subject}", func(w http.ResponseWriter, r *http.Request) {
		if e := admin(r); e != nil {
			response.Error(w, e)
			return
		}
		out, e := h.s.Price(r.Context(), r.PathValue("subject"))
		if e != nil {
			response.Error(w, e)
			return
		}
		response.OK(w, out)
	})
	mux.HandleFunc("PUT /api/admin/billing/prices/{subject}", func(w http.ResponseWriter, r *http.Request) {
		if e := admin(r); e != nil {
			response.Error(w, e)
			return
		}
		var req DraftReq
		if e := body(w, r, &req); e != nil {
			response.Error(w, e)
			return
		}
		out, e := h.s.SaveDraft(r.Context(), r.PathValue("subject"), req)
		if e != nil {
			response.Error(w, e)
			return
		}
		response.OK(w, out)
	})
	mux.HandleFunc("POST /api/admin/billing/prices/{subject}/publish", func(w http.ResponseWriter, r *http.Request) {
		if e := admin(r); e != nil {
			response.Error(w, e)
			return
		}
		var req PublishReq
		if e := body(w, r, &req); e != nil {
			response.Error(w, e)
			return
		}
		out, e := h.s.Publish(r.Context(), r.PathValue("subject"), req)
		if e != nil {
			response.Error(w, e)
			return
		}
		response.OK(w, out)
	})
	mux.HandleFunc("POST /api/admin/billing/preview", func(w http.ResponseWriter, r *http.Request) {
		if e := admin(r); e != nil {
			response.Error(w, e)
			return
		}
		h.preview(w, r, false)
	})
	mux.HandleFunc("POST /api/billing/preview", func(w http.ResponseWriter, r *http.Request) {
		if _, e := owner(r); e != nil {
			response.Error(w, e)
			return
		}
		h.preview(w, r, true)
	})
	mux.HandleFunc("GET /api/billing/settlements", func(w http.ResponseWriter, r *http.Request) {
		uid, e := owner(r)
		if e != nil {
			response.Error(w, e)
			return
		}
		h.records(w, r, uid)
	})
	mux.HandleFunc("GET /api/admin/billing/settlements", func(w http.ResponseWriter, r *http.Request) {
		if e := admin(r); e != nil {
			response.Error(w, e)
			return
		}
		h.records(w, r, 0)
	})
	mux.HandleFunc("POST /api/billing/settlements/{id}/authorize", func(w http.ResponseWriter, r *http.Request) {
		uid, e := owner(r)
		if e != nil {
			response.Error(w, e)
			return
		}
		var req AuthorizeReq
		if e = body(w, r, &req); e != nil {
			response.Error(w, e)
			return
		}
		out, e := h.s.Authorize(r.Context(), uid, r.PathValue("id"), req)
		if e != nil {
			response.Error(w, e)
			return
		}
		out.Settlement = publicSettlement(out.Settlement)
		response.OK(w, out)
	})
	mux.HandleFunc("POST /api/admin/billing/settlements/{uid}/{id}/review", func(w http.ResponseWriter, r *http.Request) {
		if e := admin(r); e != nil {
			response.Error(w, e)
			return
		}
		uid, e := strconv.ParseInt(r.PathValue("uid"), 10, 64)
		if e != nil || uid <= 0 {
			response.Error(w, ErrInvalid)
			return
		}
		var req ReviewReq
		if e = body(w, r, &req); e != nil {
			response.Error(w, e)
			return
		}
		out, e := h.s.Review(r.Context(), uid, r.PathValue("id"), req)
		if e != nil {
			response.Error(w, e)
			return
		}
		response.OK(w, out)
	})
}
func (h handler) preview(w http.ResponseWriter, r *http.Request, personal bool) {
	var req rating.Evaluation
	if e := body(w, r, &req); e != nil {
		response.Error(w, e)
		return
	}
	if personal && req.Version.Scope != "personal_reference" {
		response.Error(w, ErrForbidden)
		return
	}
	out, e := h.s.Preview(r.Context(), req)
	if e != nil {
		response.Error(w, fmt.Errorf("试算无效: %w: %v", ErrInvalid, e))
		return
	}
	response.OK(w, out)
}
func publicSettlement(s rating.Settlement) rating.Settlement {
	return *rating.PublicSettlement(&s)
}
func (h handler) records(w http.ResponseWriter, r *http.Request, uid int64) {
	p := pagination.Parse(r)
	out, e := h.s.RecordsPage(r.Context(), uid, RecordQuery{Page: p.Page, PageSize: p.PageSize, Status: r.URL.Query().Get("status"), Search: r.URL.Query().Get("q")})
	if e != nil {
		response.Error(w, e)
		return
	}
	if uid > 0 {
		for i := range out.List {
			out.List[i].Settlement = publicSettlement(out.List[i].Settlement)
		}
	}
	response.OK(w, out)
}
