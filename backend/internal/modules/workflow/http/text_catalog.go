package workflowhttp

import (
	"context"
	"encoding/json"
	"io"
	"net/http"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
)

type textCatalogService interface {
	DiscoverTextModels(context.Context, domain.TextCatalogRequest) (domain.TextCatalogDTO, error)
}

type userTextCatalogService interface {
	DiscoverMyTextModels(context.Context, domain.UserTextCatalogRequest) (domain.TextCatalogDTO, error)
}

func (h *Handler) registerTextCatalog(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/admin/text-providers/models", func(w http.ResponseWriter, r *http.Request) {
		var req domain.TextCatalogRequest
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&req) != nil || decoder.Decode(new(any)) != io.EOF {
			response.Error(w, errs.ErrBadRequestBody)
			return
		}
		svc, ok := h.svc.(textCatalogService)
		if !ok {
			response.Error(w, errs.New(10001, "模型目录暂不可用"))
			return
		}
		result, err := svc.DiscoverTextModels(r.Context(), req)
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, result)
	})
	// 我的模型：用本人填写（或本人连接已保存）的 Key 读取上游模型目录。
	mux.HandleFunc("POST /api/workflows/models/catalog", func(w http.ResponseWriter, r *http.Request) {
		var req domain.UserTextCatalogRequest
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&req) != nil || decoder.Decode(new(any)) != io.EOF {
			response.Error(w, errs.ErrBadRequestBody)
			return
		}
		svc, ok := h.svc.(userTextCatalogService)
		if !ok {
			response.Error(w, errs.New(10001, "模型目录暂不可用"))
			return
		}
		result, err := svc.DiscoverMyTextModels(r.Context(), req)
		if err != nil {
			response.Error(w, err)
			return
		}
		response.OK(w, result)
	})
}
