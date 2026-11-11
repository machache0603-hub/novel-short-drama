package workflowhttp

import (
	"backend/internal/modules/workflow/domain"
	response "backend/internal/modules/workflow/http/publicresponse"
	"backend/internal/pkg/errs"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
)

type browserService interface {
	BrowserDevices(context.Context) ([]domain.BrowserVideoDevice, error)
	BrowserPairing(context.Context) (domain.BrowserVideoPairing, error)
	RevokeBrowser(context.Context, string) error
	BrowserPair(context.Context, string, string) (map[string]string, error)
	ClaimBrowserVideo(context.Context, string) (*domain.BrowserVideoJob, error)
	BrowserVideoJob(context.Context, string, string) (*domain.BrowserVideoJob, error)
	UpdateBrowserCanvas(context.Context, string, domain.BrowserVideoCanvasUpdate) (domain.BrowserVideoCanvasCache, error)
	BrowserReference(context.Context, string, string, string) (string, string, []byte, error)
	BrowserReferenceMetadata(context.Context, string, string, string) (domain.BrowserReferenceMetadata, error)
	BrowserReferenceUpload(context.Context, string, string, string, domain.BrowserReferenceUploadRequest) (domain.BrowserReferenceUpload, error)
	BrowserReferenceUploadStatus(context.Context, string, string, string) (domain.BrowserReferenceUpload, error)
	UpdateBrowserVideo(context.Context, string, string, domain.BrowserVideoEvent) error
	BrowserUploadCheck(context.Context, string, string) error
	CompleteBrowserVideo(context.Context, string, string, []byte) error
}

func (h *Handler) RegisterBrowserRoutes(mux *http.ServeMux) {
	svc, ok := h.svc.(browserService)
	if !ok {
		return
	}
	mux.HandleFunc("GET /api/workflows/browser-video/devices", func(w http.ResponseWriter, r *http.Request) {
		result, err := svc.BrowserDevices(r.Context())
		browserResponse(w, result, err)
	})
	mux.HandleFunc("POST /api/workflows/browser-video/pairing", func(w http.ResponseWriter, r *http.Request) {
		result, err := svc.BrowserPairing(r.Context())
		browserResponse(w, result, err)
	})
	mux.HandleFunc("DELETE /api/workflows/browser-video/devices/{deviceId}", func(w http.ResponseWriter, r *http.Request) {
		browserResponse(w, nil, svc.RevokeBrowser(r.Context(), r.PathValue("deviceId")))
	})
}

func browserResponse(w http.ResponseWriter, result any, err error) {
	w.Header().Set("Cache-Control", "no-store")
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, result)
}
func browserToken(r *http.Request) string {
	return strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
}
func decodeBrowser(w http.ResponseWriter, r *http.Request, value any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if d.Decode(value) != nil || d.Decode(new(any)) != io.EOF {
		response.Error(w, errs.ErrBadRequestBody)
		return false
	}
	return true
}

var browserUploadSlots = make(chan struct{}, 2)

func (h *Handler) RegisterBrowserWorkerRoutes(mux *http.ServeMux) {
	svc, ok := h.svc.(browserService)
	if !ok {
		return
	}
	handle := func(pattern string, fn http.HandlerFunc) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			attempt, _ := strconv.ParseUint(r.Header.Get("X-Browser-Job-Attempt"), 10, 64)
			if r.Header.Get("X-Browser-Batch-Version") == "1" || r.Header.Get("X-Browser-Batch-Version") == "2" {
				r = r.WithContext(domain.WithBrowserBatchCapability(r.Context()))
			}
			if r.Header.Get("X-Browser-Batch-Version") == "2" {
				r = r.WithContext(domain.WithBrowserBatchAll(r.Context()))
			}
			if r.Header.Get("X-Browser-Prepare-Window") == "3" {
				r = r.WithContext(domain.WithBrowserPreparationWindow(r.Context()))
			}
			fn(w, r.WithContext(domain.WithBrowserAttempt(r.Context(), attempt)))
		})
	}
	if batchService, ok := h.svc.(interface {
		BrowserBatchSnapshot(context.Context, string, string) (domain.BrowserBatchSnapshot, error)
		SubmitBrowserBatch(context.Context, string, string, domain.BrowserBatchSubmitRequest) (domain.BrowserBatchSubmitReceipt, error)
	}); ok {
		handle("GET /api/browser-video/jobs/{jobId}/batch", func(w http.ResponseWriter, r *http.Request) {
			result, err := batchService.BrowserBatchSnapshot(r.Context(), browserToken(r), r.PathValue("jobId"))
			browserResponse(w, result, err)
		})
		handle("POST /api/browser-video/jobs/{jobId}/submit-batch", func(w http.ResponseWriter, r *http.Request) {
			r.Body = http.MaxBytesReader(w, r.Body, 32768)
			d := json.NewDecoder(r.Body)
			d.DisallowUnknownFields()
			var req domain.BrowserBatchSubmitRequest
			if d.Decode(&req) != nil || d.Decode(new(any)) != io.EOF {
				response.Error(w, errs.ErrBadRequestBody)
				return
			}
			result, err := batchService.SubmitBrowserBatch(r.Context(), browserToken(r), r.PathValue("jobId"), req)
			browserResponse(w, result, err)
		})
	}
	handle("POST /api/browser-video/pair", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Code string `json:"code"`
			Name string `json:"name"`
		}
		if !decodeBrowser(w, r, &req) {
			return
		}
		result, err := svc.BrowserPair(r.Context(), req.Code, req.Name)
		browserResponse(w, result, err)
	})
	handle("POST /api/browser-video/claim", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(browserToken(r), "bv.pool.") && r.Header.Get("X-Browser-Pool-Version") != "1" {
			browserResponse(w, nil, errs.InvalidParam(60041, "网站账号池需要 0.1.16 或更新的浏览器扩展"))
			return
		}
		ctx := r.Context()
		if r.Header.Get("X-Browser-Native-References-Version") == "1" {
			ctx = domain.WithBrowserNativeReferences(ctx)
		}
		if r.Header.Get("X-Browser-Review-Retry-Version") == "1" {
			ctx = domain.WithBrowserRetryCapability(ctx)
		}
		result, err := svc.ClaimBrowserVideo(ctx, browserToken(r))
		browserResponse(w, result, err)
	})
	handle("GET /api/browser-video/jobs/{jobId}", func(w http.ResponseWriter, r *http.Request) {
		result, err := svc.BrowserVideoJob(r.Context(), browserToken(r), r.PathValue("jobId"))
		browserResponse(w, result, err)
	})
	handle("PUT /api/browser-video/canvas", func(w http.ResponseWriter, r *http.Request) {
		var req domain.BrowserVideoCanvasUpdate
		if !decodeBrowser(w, r, &req) {
			return
		}
		result, err := svc.UpdateBrowserCanvas(r.Context(), browserToken(r), req)
		browserResponse(w, result, err)
	})
	handle("GET /api/browser-video/jobs/{jobId}/references/{assetId}", func(w http.ResponseWriter, r *http.Request) {
		_, mime, data, err := svc.BrowserReference(r.Context(), browserToken(r), r.PathValue("jobId"), r.PathValue("assetId"))
		if err != nil {
			response.Error(w, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", mime)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = w.Write(data)
	})
	handle("GET /api/browser-video/jobs/{jobId}/references/{assetId}/metadata", func(w http.ResponseWriter, r *http.Request) {
		result, err := svc.BrowserReferenceMetadata(r.Context(), browserToken(r), r.PathValue("jobId"), r.PathValue("assetId"))
		browserResponse(w, result, err)
	})
	handle("PUT /api/browser-video/jobs/{jobId}/references/{assetId}/direct-upload", func(w http.ResponseWriter, r *http.Request) {
		var req domain.BrowserReferenceUploadRequest
		if !decodeBrowser(w, r, &req) {
			return
		}
		result, err := svc.BrowserReferenceUpload(r.Context(), browserToken(r), r.PathValue("jobId"), r.PathValue("assetId"), req)
		browserResponse(w, result, err)
	})
	handle("GET /api/browser-video/jobs/{jobId}/references/{assetId}/direct-upload", func(w http.ResponseWriter, r *http.Request) {
		result, err := svc.BrowserReferenceUploadStatus(r.Context(), browserToken(r), r.PathValue("jobId"), r.PathValue("assetId"))
		browserResponse(w, result, err)
	})
	handle("POST /api/browser-video/jobs/{jobId}/events", func(w http.ResponseWriter, r *http.Request) {
		var event domain.BrowserVideoEvent
		if !decodeBrowser(w, r, &event) {
			return
		}
		browserResponse(w, nil, svc.UpdateBrowserVideo(r.Context(), browserToken(r), r.PathValue("jobId"), event))
	})
	handle("POST /api/browser-video/jobs/{jobId}/result", func(w http.ResponseWriter, r *http.Request) {
		if err := svc.BrowserUploadCheck(r.Context(), browserToken(r), r.PathValue("jobId")); err != nil {
			browserResponse(w, nil, err)
			return
		}
		select {
		case browserUploadSlots <- struct{}{}:
			defer func() { <-browserUploadSlots }()
		default:
			browserResponse(w, nil, errs.InvalidParam(60041, "正在保存其他视频，请稍后重试回传"))
			return
		}
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 200<<20))
		if err != nil {
			browserResponse(w, nil, errs.ErrBadRequestBody)
			return
		}
		browserResponse(w, nil, svc.CompleteBrowserVideo(r.Context(), browserToken(r), r.PathValue("jobId"), data))
	})
}
