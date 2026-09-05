package remote

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"backend/internal/pkg/response"
)

const maxUploadBody = 256 << 20

const maxJSONBody = 4 << 20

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

// sid 取会话 id:优先请求头 X-Remote-Session;
// <img>/<video> 等标签无法带请求头,退回 query 参数 sid。
func sid(r *http.Request) string {
	if h := r.Header.Get("X-Remote-Session"); h != "" {
		return h
	}
	return r.URL.Query().Get("sid")
}

func (h *handler) connect(w http.ResponseWriter, r *http.Request) {
	var req ConnectReq
	if !h.decode(w, r, &req, ErrInvalidReq) {
		return
	}
	dto, err := h.svc.Connect(r.Context(), req)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

// status 探活:前端刷新后拿旧会话 id 来问「还连着吗」。
// 会话不存在/已过期是正常答案而不是错误,返回 data:null,避免前端每次刷新都收到一个 401。
func (h *handler) status(w http.ResponseWriter, r *http.Request) {
	dto, err := h.svc.Status(r.Context(), sid(r))
	if errors.Is(err, ErrSession) {
		response.OK(w, nil)
		return
	}
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) disconnect(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.Disconnect(r.Context(), sid(r)); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) list(w http.ResponseWriter, r *http.Request) {
	out, err := h.svc.List(r.Context(), sid(r), r.URL.Query().Get("dir"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, out)
}

func (h *handler) readFile(w http.ResponseWriter, r *http.Request) {
	content, err := h.svc.Read(r.Context(), sid(r), r.URL.Query().Get("path"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, map[string]string{"path": r.URL.Query().Get("path"), "content": content})
}

func (h *handler) raw(w http.ResponseWriter, r *http.Request) {
	data, dto, err := h.svc.ReadRaw(r.Context(), sid(r), r.URL.Query().Get("path"))
	if err != nil {
		response.Error(w, err)
		return
	}
	contentType := mime.TypeByExtension(strings.ToLower(filepath.Ext(dto.Name)))
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	if isRemoteActiveContent(contentType) {
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": dto.Name}))
	}
	mod, _ := time.Parse(time.RFC3339, dto.UpdatedAt)
	http.ServeContent(w, r, dto.Name, mod, bytes.NewReader(data))
}

func isRemoteActiveContent(contentType string) bool {
	t := strings.ToLower(contentType)
	return strings.Contains(t, "html") || strings.Contains(t, "svg") || strings.Contains(t, "xml") ||
		strings.Contains(t, "javascript")
}

func (h *handler) write(w http.ResponseWriter, r *http.Request) {
	var req WriteReq
	if !h.decode(w, r, &req, ErrPath) {
		return
	}
	if err := h.svc.Write(r.Context(), sid(r), req.Path, req.Content); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) mkdir(w http.ResponseWriter, r *http.Request) {
	var req MkdirReq
	if !h.decode(w, r, &req, ErrPath) {
		return
	}
	if err := h.svc.Mkdir(r.Context(), sid(r), req.Path); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) rename(w http.ResponseWriter, r *http.Request) {
	var req RenameReq
	if !h.decode(w, r, &req, ErrPath) {
		return
	}
	if err := h.svc.Rename(r.Context(), sid(r), req.From, req.To); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

func (h *handler) copy(w http.ResponseWriter, r *http.Request) {
	var req CopyReq
	if !h.decode(w, r, &req, ErrPath) {
		return
	}
	dto, err := h.svc.Copy(r.Context(), sid(r), req.From, req.ToDir)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, dto)
}

func (h *handler) remove(w http.ResponseWriter, r *http.Request) {
	if err := h.svc.Remove(r.Context(), sid(r), r.URL.Query().Get("path")); err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, nil)
}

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
		data, err := io.ReadAll(io.LimitReader(f, maxUploadSize+1))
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
	out, err := h.svc.Upload(r.Context(), sid(r), dir, files)
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, out)
}

func (h *handler) search(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	out, err := h.svc.Search(r.Context(), sid(r), q.Get("root"), q.Get("q"))
	if err != nil {
		response.Error(w, err)
		return
	}
	response.OK(w, out)
}
