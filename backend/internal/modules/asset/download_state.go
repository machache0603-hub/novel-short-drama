package asset

import (
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"
	"context"
	"net/http"
)

// Browser handoff is deliberately distinct from a completed filesystem write.
type DownloadStateDTO struct {
	AssetID string `json:"assetId"`
	Version string `json:"version"`
	Status  string `json:"status"`
	At      string `json:"at"`
}
type DownloadMarkReq struct {
	Version string `json:"version"`
	Status  string `json:"status"`
}

var errDownloadState = errs.InvalidParam(70011, "下载状态或文件版本无效，请刷新后重试")

func (s *service) DownloadStates(ctx context.Context) ([]DownloadStateDTO, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return nil, err
	}
	return s.repo.DownloadStates(ctx)
}
func (s *service) MarkDownloaded(ctx context.Context, id string, req DownloadMarkReq) (DownloadStateDTO, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return DownloadStateDTO{}, err
	}
	if req.Version == "" || len(req.Version) > 64 || (req.Status != "saved" && req.Status != "browser") {
		return DownloadStateDTO{}, errDownloadState
	}
	return s.repo.MarkDownloaded(ctx, id, req)
}
func (h *handler) downloadStates(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	states, err := h.svc.DownloadStates(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, states)
}
func (h *handler) markDownloaded(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	var req DownloadMarkReq
	if !h.decode(w, r, &req, errDownloadState) {
		return
	}
	state, err := h.svc.MarkDownloaded(r.Context(), r.PathValue("id"), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, state)
}
