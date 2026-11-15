package workflowhttp

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strconv"

	"backend/internal/modules/workflow/domain"
	response "backend/internal/modules/workflow/http/publicresponse"
	"backend/internal/pkg/errs"
)

type canvasVideoService interface {
	CanvasVideoDevices(context.Context) ([]domain.CanvasVideoDevice, error)
	CanvasVideoPairing(context.Context) (domain.BrowserVideoPairing, error)
	RevokeCanvasVideo(context.Context, string) error
	PairCanvasVideo(context.Context, string, string, string, string) (map[string]string, error)
	ClaimCanvasVideo(context.Context, string) (*domain.CanvasVideoWork, error)
	CanvasVideoJob(context.Context, string, string) (*domain.CanvasVideoWork, error)
	UpdateCanvasVideo(context.Context, string, string, domain.CanvasVideoEvent) error
	CompleteCanvasVideo(context.Context, string, string, []byte) error
	CanvasVideoUploadCheck(context.Context, string, string) error
	ResumeCanvasVideo(context.Context, string) error
	PermitCanvasVideo(context.Context, string, string, string) (map[string]bool, error)
	CanvasVideoReference(context.Context, string, string, string) (domain.CanvasVideoReference, []byte, error)
	CanvasVideoReferenceMetadata(context.Context, string, string, string) (domain.CanvasVideoReference, error)
}

type canvasVideoScheduler interface {
	ClaimCanvasVideoNext(context.Context, string, domain.CanvasVideoClaim) (*domain.CanvasVideoWork, error)
	CanvasVideoSessionStatus(context.Context, string, string) (domain.CanvasVideoSession, error)
}

type canvasVideoSchedulerWithSession interface {
	ClaimCanvasVideoNextWithSession(context.Context, string, domain.CanvasVideoClaim) (domain.CanvasVideoClaimResult, error)
}

type canvasVideoProfiles interface {
	CanvasVideoProfiles(context.Context, string) (domain.CanvasVideoProfilePool, error)
	AcquireCanvasVideoProfile(context.Context, string, domain.CanvasVideoProfileRequest) (*domain.CanvasVideoSession, error)
	CleanupCanvasVideoProfile(context.Context, string, string, bool) (map[string]any, error)
}

type canvasVideoRetry interface {
	CanvasVideoRetryStatus(context.Context, string, string) (domain.CanvasVideoRetryStatus, error)
	RetryCanvasVideo(context.Context, string, string) (string, error)
}

type canvasVideoConnectionControls interface {
	CanvasVideoConnection(context.Context, string) (domain.CanvasConnectionStatus, error)
	StopCanvasVideoConnection(context.Context, string) (domain.CanvasConnectionStatus, error)
	StartCanvasVideoConnection(context.Context, string) (domain.CanvasConnectionStatus, error)
	DisconnectCanvasVideoConnection(context.Context, string) (domain.CanvasConnectionStatus, error)
	DisconnectCanvasVideo(context.Context, string, bool) (domain.CanvasConnectionStatus, error)
}

func (h *Handler) RegisterCanvasVideoRoutes(mux *http.ServeMux) {
	svc, ok := h.svc.(canvasVideoService)
	if !ok {
		return
	}
	mux.HandleFunc("GET /api/workflows/canvas-video/devices", func(w http.ResponseWriter, r *http.Request) {
		value, err := svc.CanvasVideoDevices(r.Context())
		browserResponse(w, value, err)
	})
	mux.HandleFunc("POST /api/workflows/canvas-video/pairing", func(w http.ResponseWriter, r *http.Request) {
		value, err := svc.CanvasVideoPairing(r.Context())
		browserResponse(w, value, err)
	})
	mux.HandleFunc("DELETE /api/workflows/canvas-video/devices/{deviceId}", func(w http.ResponseWriter, r *http.Request) {
		browserResponse(w, nil, svc.RevokeCanvasVideo(r.Context(), r.PathValue("deviceId")))
	})
	if controls, ok := h.svc.(canvasVideoConnectionControls); ok {
		mux.HandleFunc("POST /api/workflows/canvas-video/devices/{deviceId}/disconnect", func(w http.ResponseWriter, r *http.Request) {
			var req struct {
				StopTasks bool `json:"stopTasks"`
			}
			if !decodeBrowser(w, r, &req) {
				return
			}
			value, err := controls.DisconnectCanvasVideo(r.Context(), r.PathValue("deviceId"), req.StopTasks)
			browserResponse(w, value, err)
		})
	}
	mux.HandleFunc("POST /api/workflows/canvas-video/jobs/{jobId}/resume", func(w http.ResponseWriter, r *http.Request) {
		browserResponse(w, nil, svc.ResumeCanvasVideo(r.Context(), r.PathValue("jobId")))
	})
	if retry, ok := h.svc.(canvasVideoRetry); ok {
		mux.HandleFunc("GET /api/workflows/{workflowId}/canvas-video/{jobId}/retry", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			value, err := retry.CanvasVideoRetryStatus(r.Context(), r.PathValue("workflowId"), r.PathValue("jobId"))
			browserResponse(w, value, err)
		})
		mux.HandleFunc("POST /api/workflows/{workflowId}/canvas-video/{jobId}/retry", func(w http.ResponseWriter, r *http.Request) {
			id, err := retry.RetryCanvasVideo(r.Context(), r.PathValue("workflowId"), r.PathValue("jobId"))
			browserResponse(w, map[string]string{"runId": id}, err)
		})
	}
}
func (h *Handler) RegisterCanvasVideoWorkerRoutes(mux *http.ServeMux) {
	svc, ok := h.svc.(canvasVideoService)
	if !ok {
		return
	}
	worker := func(pattern string, handler http.HandlerFunc) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			attempt, _ := strconv.ParseUint(r.Header.Get("X-Canvas-Job-Attempt"), 10, 64)
			referencesVersion := 0
			if r.Header.Get("X-Canvas-References-Version") == "1" {
				referencesVersion = 1
			}
			ctx := domain.WithCanvasClient(domain.WithCanvasAttempt(r.Context(), attempt), r.Header.Get("X-Canvas-Client-Version"), referencesVersion)
			if r.Header.Get("X-Canvas-Retry-Version") == "1" {
				ctx = domain.WithCanvasRetry(ctx, 1)
			}
			ctx = domain.WithCanvasWorker(ctx, r.Header.Get("X-Canvas-Session-ID"), r.Header.Get("X-Canvas-Worker-ID"))
			handler(w, r.WithContext(ctx))
		})
	}
	if controls, ok := h.svc.(canvasVideoConnectionControls); ok {
		worker("GET /api/canvas-video/connection", func(w http.ResponseWriter, r *http.Request) {
			value, err := controls.CanvasVideoConnection(r.Context(), browserToken(r))
			browserResponse(w, value, err)
		})
		for _, action := range []struct {
			name string
			call func(context.Context, string) (domain.CanvasConnectionStatus, error)
		}{{"stop", controls.StopCanvasVideoConnection}, {"start", controls.StartCanvasVideoConnection}, {"disconnect", controls.DisconnectCanvasVideoConnection}} {
			worker("POST /api/canvas-video/connection/"+action.name, func(w http.ResponseWriter, r *http.Request) {
				var req struct{}
				if !decodeBrowser(w, r, &req) {
					return
				}
				value, err := action.call(r.Context(), browserToken(r))
				browserResponse(w, value, err)
			})
		}
	}
	if profiles, ok := h.svc.(canvasVideoProfiles); ok {
		worker("GET /api/canvas-video/profiles", func(w http.ResponseWriter, r *http.Request) {
			value, err := profiles.CanvasVideoProfiles(r.Context(), browserToken(r))
			browserResponse(w, value, err)
		})
		worker("POST /api/canvas-video/profiles/acquire", func(w http.ResponseWriter, r *http.Request) {
			var req domain.CanvasVideoProfileRequest
			if !decodeBrowser(w, r, &req) {
				return
			}
			value, err := profiles.AcquireCanvasVideoProfile(r.Context(), browserToken(r), req)
			browserResponse(w, value, err)
		})
		worker("POST /api/canvas-video/profiles/{sessionId}/cleanup", func(w http.ResponseWriter, r *http.Request) {
			var req struct {
				Confirm bool `json:"confirm"`
			}
			if !decodeBrowser(w, r, &req) {
				return
			}
			value, err := profiles.CleanupCanvasVideoProfile(r.Context(), browserToken(r), r.PathValue("sessionId"), req.Confirm)
			browserResponse(w, value, err)
		})
	}
	worker("POST /api/canvas-video/pair", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Code    string `json:"code"`
			Name    string `json:"name"`
			Runtime string `json:"runtime"`
			Version string `json:"version"`
		}
		if !decodeBrowser(w, r, &req) {
			return
		}
		value, err := svc.PairCanvasVideo(r.Context(), req.Code, req.Name, req.Runtime, req.Version)
		browserResponse(w, value, err)
	})
	worker("POST /api/canvas-video/claim", func(w http.ResponseWriter, r *http.Request) {
		value, err := svc.ClaimCanvasVideo(r.Context(), browserToken(r))
		browserResponse(w, value, err)
	})
	if scheduler, ok := h.svc.(canvasVideoScheduler); ok {
		worker("POST /api/canvas-video/claim-next", func(w http.ResponseWriter, r *http.Request) {
			var req domain.CanvasVideoClaim
			if !decodeBrowser(w, r, &req) {
				return
			}
			if combined, ok := h.svc.(canvasVideoSchedulerWithSession); ok {
				value, err := combined.ClaimCanvasVideoNextWithSession(r.Context(), browserToken(r), req)
				browserResponse(w, value, err)
				return
			}
			value, err := scheduler.ClaimCanvasVideoNext(r.Context(), browserToken(r), req)
			if err != nil {
				browserResponse(w, nil, err)
				return
			}
			session, err := scheduler.CanvasVideoSessionStatus(r.Context(), browserToken(r), req.SessionID)
			browserResponse(w, domain.CanvasVideoClaimResult{Job: value, Session: session}, err)
		})
	}
	worker("GET /api/canvas-video/jobs/{jobId}", func(w http.ResponseWriter, r *http.Request) {
		value, err := svc.CanvasVideoJob(r.Context(), browserToken(r), r.PathValue("jobId"))
		browserResponse(w, value, err)
	})
	worker("GET /api/canvas-video/jobs/{jobId}/references/{assetId}", func(w http.ResponseWriter, r *http.Request) {
		ref, data, err := svc.CanvasVideoReference(r.Context(), browserToken(r), r.PathValue("jobId"), r.PathValue("assetId"))
		if err != nil {
			browserResponse(w, nil, err)
			return
		}
		w.Header().Set("Content-Type", ref.Mime)
		w.Header().Set("Content-Length", strconv.Itoa(len(data)))
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = w.Write(data)
	})
	worker("GET /api/canvas-video/jobs/{jobId}/references/{assetId}/metadata", func(w http.ResponseWriter, r *http.Request) {
		ref, err := svc.CanvasVideoReferenceMetadata(r.Context(), browserToken(r), r.PathValue("jobId"), r.PathValue("assetId"))
		w.Header().Set("Cache-Control", "no-store")
		browserResponse(w, ref, err)
	})
	worker("POST /api/canvas-video/jobs/{jobId}/events", func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, 65536)
		decoder := json.NewDecoder(r.Body)
		decoder.DisallowUnknownFields()
		var event domain.CanvasVideoEvent
		if decoder.Decode(&event) != nil || decoder.Decode(new(any)) != io.EOF {
			response.Error(w, errs.ErrBadRequestBody)
			return
		}
		browserResponse(w, nil, svc.UpdateCanvasVideo(r.Context(), browserToken(r), r.PathValue("jobId"), event))
	})
	worker("POST /api/canvas-video/jobs/{jobId}/permit", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Stage string `json:"stage"`
		}
		if !decodeBrowser(w, r, &req) {
			return
		}
		value, err := svc.PermitCanvasVideo(r.Context(), browserToken(r), r.PathValue("jobId"), req.Stage)
		browserResponse(w, value, err)
	})
	worker("POST /api/canvas-video/jobs/{jobId}/result", func(w http.ResponseWriter, r *http.Request) {
		if err := svc.CanvasVideoUploadCheck(r.Context(), browserToken(r), r.PathValue("jobId")); err != nil {
			browserResponse(w, nil, err)
			return
		}
		select {
		case browserUploadSlots <- struct{}{}:
			defer func() { <-browserUploadSlots }()
		default:
			browserResponse(w, nil, errs.InvalidParam(60047, "正在保存其他视频，请稍后重试原结果回传"))
			return
		}
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 200<<20))
		if err != nil {
			response.Error(w, errs.ErrBadRequestBody)
			return
		}
		browserResponse(w, nil, svc.CompleteCanvasVideo(r.Context(), browserToken(r), r.PathValue("jobId"), data))
	})
}
