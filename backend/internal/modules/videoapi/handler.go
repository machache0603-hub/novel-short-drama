package videoapi

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"backend/internal/pkg/ctxutil"
)

type apiKeyContext struct{}
type rateWindow struct {
	start time.Time
	count int
}

// Public API deliberately has no application envelope: its wire contract is
// versioned independently from the browser/admin API.
func writeAPI(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
func writeAPIError(w http.ResponseWriter, err error) {
	e := safeError(err)
	status := e.Status
	if status < 400 || status > 599 {
		status = 500
	}
	writeAPI(w, status, map[string]any{"error": map[string]string{"code": e.Code, "message": e.Message, "type": "api_error"}})
}
func decodeJSON(w http.ResponseWriter, r *http.Request, target any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 128<<10)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return apiError(400, "invalid_request", "JSON 格式、字段或字段类型不合法，请按接口文档填写。")
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return apiError(400, "invalid_request", "请求体只能包含一个 JSON 对象。")
	}
	return nil
}
func (m *Module) authenticate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header := r.Header.Get("Authorization")
		token, ok := strings.CutPrefix(header, "Bearer ")
		if !ok || !strings.HasPrefix(token, "sk-") || len(token) != 67 {
			writeAPIError(w, apiError(401, "invalid_api_key", "请使用有效的 Bearer API Key。"))
			return
		}
		hash := digest([]byte(token))
		var key Key
		if err := m.repo.access(r.Context(), false, func(s *state) error {
			for _, record := range s.Keys {
				match := subtle.ConstantTimeCompare([]byte(hash), []byte(record.Hash)) == 1
				if match && record.RevokedAt == "" {
					key = record.Key
				}
			}
			return nil
		}); err != nil {
			writeAPIError(w, err)
			return
		}
		if key.ID == "" {
			writeAPIError(w, apiError(401, "invalid_api_key", "API Key 无效或已撤销。"))
			return
		}
		user, err := m.users.CheckUser(r.Context(), key.UserID)
		if err != nil {
			writeAPIError(w, apiError(403, "account_unavailable", "API Key 绑定的账户不可用。"))
			return
		}
		if !m.rateAllowed(key.ID) {
			w.Header().Set("Retry-After", "60")
			writeAPIError(w, apiError(429, "rate_limit_exceeded", "请求过于频繁，请稍后再试。"))
			return
		}
		ctx := ctxutil.WithCurrentUser(r.Context(), user)
		ctx = context.WithValue(ctx, apiKeyContext{}, key)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
func (m *Module) rateAllowed(id string) bool {
	m.rateMu.Lock()
	defer m.rateMu.Unlock()
	now := time.Now()
	window := m.rates[id]
	if now.Sub(window.start) >= time.Minute {
		window = rateWindow{start: now}
	}
	window.count++
	m.rates[id] = window
	if len(m.rates) > 2048 {
		for key, item := range m.rates {
			if now.Sub(item.start) > time.Minute {
				delete(m.rates, key)
			}
		}
	}
	return window.count <= 1200
}
func requestKey(r *http.Request) Key { key, _ := r.Context().Value(apiKeyContext{}).(Key); return key }

type publicModelList struct {
	Object string           `json:"object"`
	Data   []map[string]any `json:"data"`
}

func (m *Module) publicModels(ctx context.Context) (publicModelList, error) {
	routes, err := m.engine.Routes(ctx)
	if err != nil {
		return publicModelList{}, err
	}
	available := map[string]Route{}
	for _, route := range routes {
		available[route.Ref] = route
	}
	data := []map[string]any{}
	err = m.repo.access(ctx, false, func(s *state) error {
		ids := make([]string, 0, len(s.Aliases))
		for id := range s.Aliases {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		for _, id := range ids {
			alias := s.Aliases[id]
			route, ok := available[alias.RouteRef]
			if alias.Enabled && ok {
				entry := map[string]any{"id": alias.ID, "object": "model", "name": alias.Name, "owned_by": "platform"}
				if route.PriceDescription != nil {
					entry["priceDescription"] = route.PriceDescription
				}
				if len(route.Capabilities) > 0 {
					entry["capabilities"] = route.Capabilities
				}
				data = append(data, entry)
			}
		}
		return nil
	})
	return publicModelList{Object: "list", Data: data}, err
}
func (m *Module) listModels(w http.ResponseWriter, r *http.Request) {
	models, err := m.publicModels(r.Context())
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeAPI(w, 200, models)
}
func (m *Module) submit(w http.ResponseWriter, r *http.Request) {
	var req Request
	if err := decodeJSON(w, r, &req); err != nil {
		writeAPIError(w, err)
		return
	}
	task, err := m.createTask(r.Context(), requestKey(r), r.Header.Get("Idempotency-Key"), req)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	w.Header().Set("Location", "/v1/videos/"+task.ID)
	writeAPI(w, http.StatusAccepted, publicTask(task))
}
func (m *Module) getTask(w http.ResponseWriter, r *http.Request) {
	task, err := m.lookupTask(r.Context(), requestKey(r).UserID, r.PathValue("id"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeAPI(w, 200, publicTask(task.Task))
}
func (m *Module) content(w http.ResponseWriter, r *http.Request) {
	task, err := m.lookupTask(r.Context(), requestKey(r).UserID, r.PathValue("id"))
	if err != nil {
		writeAPIError(w, err)
		return
	}
	if task.Status != "completed" || task.OutputAssetID == "" {
		writeAPIError(w, apiError(409, "video_not_ready", "视频尚未完成。"))
		return
	}
	asset, data, err := m.assets.File(r.Context(), task.OutputAssetID)
	if err != nil {
		writeAPIError(w, apiError(404, "content_not_found", "视频文件不存在，请联系管理员。"))
		return
	}
	w.Header().Set("Content-Type", asset.Mime)
	w.Header().Set("Content-Disposition", mime.FormatMediaType("inline", map[string]string{"filename": asset.Name}))
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, asset.Name, time.Unix(task.CompletedAt, 0), bytes.NewReader(data))
}
func (m *Module) upload(w http.ResponseWriter, r *http.Request) {
	select {
	case m.uploads <- struct{}{}:
		defer func() { <-m.uploads }()
	default:
		w.Header().Set("Retry-After", "5")
		writeAPIError(w, apiError(429, "uploads_busy", "上传繁忙，请稍后重试。"))
		return
	}
	const maxUpload = 100 << 20
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload+(1<<20))
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		writeAPIError(w, apiError(400, "invalid_upload", "请以 multipart/form-data 上传单个 file，文件不能超过 100 MB。"))
		return
	}
	defer r.MultipartForm.RemoveAll()
	if len(r.MultipartForm.File) != 1 || len(r.MultipartForm.File["file"]) != 1 || len(r.MultipartForm.Value) != 0 {
		writeAPIError(w, apiError(400, "invalid_upload", "只能上传一个名为 file 的文件字段。"))
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		writeAPIError(w, apiError(400, "invalid_upload", "缺少 file 文件。"))
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxUpload+1))
	if err != nil || len(data) == 0 || len(data) > maxUpload {
		writeAPIError(w, apiError(400, "invalid_upload", "文件为空、读取失败或超过 100 MB。"))
		return
	}
	filename := filepath.Base(strings.ReplaceAll(header.Filename, "\\", "/"))
	if len(filename) > 200 || strings.ContainsAny(filename, "\r\n") {
		writeAPIError(w, apiError(400, "invalid_upload", "文件名无效。"))
		return
	}
	mimeType, limit := uploadMediaType(data)
	if mimeType == "" {
		writeAPIError(w, apiError(400, "unsupported_media_type", "参考素材支持 PNG、JPEG、WebP、MP4、MOV、MP3 和 WAV。"))
		return
	}
	if len(data) > limit {
		writeAPIError(w, apiError(400, "media_too_large", "图片不能超过 5 MB、音频不能超过 15 MB、视频不能超过 100 MB。"))
		return
	}
	asset, err := m.assets.Upload(r.Context(), filename, mimeType, data)
	if err != nil {
		writeAPIError(w, err)
		return
	}
	writeAPI(w, http.StatusCreated, map[string]any{"id": asset.ID, "object": "file", "filename": asset.Name, "mime_type": asset.Mime, "bytes": len(data)})
}

func uploadMediaType(data []byte) (string, int) {
	detected := http.DetectContentType(data)
	switch detected {
	case "image/png", "image/jpeg", "image/webp":
		return detected, 5 << 20
	case "video/mp4":
		return detected, 100 << 20
	case "audio/wave", "audio/x-wav", "audio/wav":
		return "audio/wav", 15 << 20
	case "audio/mpeg":
		return detected, 15 << 20
	}
	if len(data) >= 16 && string(data[4:8]) == "ftyp" && string(data[8:12]) == "qt  " {
		return "video/quicktime", 100 << 20
	}
	if len(data) >= 3 && (string(data[:3]) == "ID3" || data[0] == 0xff && data[1]&0xe0 == 0xe0 && data[1]&0x06 != 0) {
		return "audio/mpeg", 15 << 20
	}
	return "", 0
}
