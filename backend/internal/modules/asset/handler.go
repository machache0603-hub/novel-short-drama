package asset

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strings"
	"time"

	"backend/internal/pkg/response"
)

const (
	maxUploadBody = 256 << 20 // 整个上传请求体上限 256MB
	maxJSONBody   = 1 << 20   // 目录、改名、排序等 JSON 请求体上限 1MB
)

type handler struct {
	svc        Service
	uploadGate chan struct{}
}

func (h *handler) decode(w http.ResponseWriter, r *http.Request, dst any, bad error) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBody)
	if err := json.NewDecoder(r.Body).Decode(dst); err != nil {
		response.Error(w, bad)
		return false
	}
	return true
}

func (h *handler) tree(w http.ResponseWriter, r *http.Request) {
	nodes, err := h.svc.Tree(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nodes)
}

func (h *handler) list(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, err := assetPageLimit(q.Get("limit"))
	if err != nil {
		response.Error(w, err)
		return
	}
	items, err := h.svc.List(r.Context(), q.Get("dir"), q.Get("kind"), q.Get("tag"), q.Get("q"))
	if err != nil {
		response.Error(w, err)
		return
	}
	if limit == 0 {
		response.OK(w, items)
		return
	}
	page, err := assetPage(items, q.Get("after"), limit)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, page)
}

func (h *handler) tags(w http.ResponseWriter, r *http.Request) {
	tags, err := h.svc.Tags(r.Context())
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, tags)
}

func (h *handler) createDir(w http.ResponseWriter, r *http.Request) {
	var req CreateDirReq
	if !h.decode(w, r, &req, ErrInvalidPath) {
		return
	}
	if err := h.svc.CreateDir(r.Context(), req.Path); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) renameDir(w http.ResponseWriter, r *http.Request) {
	var req RenameDirReq
	if !h.decode(w, r, &req, ErrInvalidName) {
		return
	}
	path, err := h.svc.RenameDir(r.Context(), req.Path, req.Name)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, RenameDirResp{Path: path})
}

func (h *handler) deleteDir(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.DeleteDir(r.Context(), r.URL.Query().Get("path")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

// upload multipart 表单:dir 目标目录(可空=根);files 文件(可多个);
// paths 与 files 一一对应的相对路径(文件夹上传时携带层级,可缺省)。
func (h *handler) upload(w http.ResponseWriter, r *http.Request) {
	if h.uploadGate != nil {
		select {
		case h.uploadGate <- struct{}{}:
			defer func() { <-h.uploadGate }()
		case <-r.Context().Done():
			response.Error(w, r.Context().Err())
			return
		}
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBody)
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		response.Error(w, ErrTooLarge)
		return
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()

	dir := r.FormValue("dir")
	fhs := r.MultipartForm.File["files"]
	paths := r.MultipartForm.Value["paths"]
	files := make([]UploadFile, 0, len(fhs))
	for i, fh := range fhs {
		f, err := fh.Open()
		if err != nil {
			response.Error(w, err)
			return
		}
		data, err := io.ReadAll(io.LimitReader(f, maxFileSize+1))
		_ = f.Close()
		if err != nil {
			response.Error(w, err)
			return
		}
		rel := fh.Filename
		if i < len(paths) && paths[i] != "" {
			rel = paths[i]
		}
		files = append(files, UploadFile{RelPath: rel, Data: data})
	}
	out, err := h.svc.Upload(r.Context(), dir, files, r.FormValue("conflict"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, out)
}

// raw 输出文件原始内容;http.ServeContent 提供 Range 支持,音视频可拖动进度。
func (h *handler) raw(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	dto, body, digest, err := openServiceRaw(r.Context(), h.svc, r.PathValue("id"))
	if err != nil {
		response.Error(w, err)
		return
	}
	defer body.Close()
	if stream, ok := body.(*objectStream); ok {
		stream.rangeHint(r)
		if err := stream.prepare(r); err != nil {
			response.Error(w, err)
			return
		}
	}
	w.Header().Set("Content-Type", dto.Mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	if r.URL.Query().Get("download") == "1" {
		name := downloadFilename(r.URL.Query().Get("filename"), dto.Name)
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
		w.Header().Set("Cache-Control", "private, no-store")
	} else if dto.Kind == "doc" || isActiveContentType(dto.Mime) {
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": dto.Name}))
	}
	w.Header().Set("X-Asset-Version", dto.ContentVersion)
	if r.Header.Get("X-Media-Identity") == "1" {
		w.Header().Set("X-Asset-SHA256", digest)
	}
	mod, _ := time.Parse(time.RFC3339, dto.UpdatedAt)
	http.ServeContent(w, r, dto.Name, mod, body)
}

func isActiveContentType(contentType string) bool {
	t := strings.ToLower(contentType)
	return strings.Contains(t, "html") || strings.Contains(t, "svg") || strings.Contains(t, "xml") ||
		strings.Contains(t, "javascript")
}

func (h *handler) update(w http.ResponseWriter, r *http.Request) {
	var req UpdateReq
	if !h.decode(w, r, &req, ErrInvalidName) {
		return
	}
	dto, err := h.svc.Update(r.Context(), r.PathValue("id"), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) copy(w http.ResponseWriter, r *http.Request) {
	var req CopyReq
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBody)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		response.Error(w, ErrInvalidPath)
		return
	}
	dto, err := h.svc.Copy(r.Context(), r.PathValue("id"), req.Dir)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) move(w http.ResponseWriter, r *http.Request) {
	var req MoveReq
	if !h.decode(w, r, &req, ErrInvalidPath) {
		return
	}
	dto, err := h.svc.Move(r.Context(), r.PathValue("id"), req.Dir)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) reorder(w http.ResponseWriter, r *http.Request) {
	var req ReorderReq
	if !h.decode(w, r, &req, ErrInvalidPath) {
		return
	}
	if err := h.svc.Reorder(r.Context(), req.Dir, req.IDs); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) remove(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.Delete(r.Context(), r.PathValue("id")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}
