package app

import (
	"backend/internal/pkg/ctxutil"
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime"
	"net/http"
	"strings"
	"time"
)

// Short-lived capabilities are created only after an authenticated asset read.
// 链接只授权一个资产，通常一小时；长时喵呜任务两小时，重启后失效。
type videoAssetLinks struct {
	secret [32]byte
	assets AssetReader
}
type mediaGrant struct {
	User    int64  `json:"u"`
	Asset   string `json:"a"`
	Expires int64  `json:"e"`
}

func newVideoAssetLinks(assets AssetReader) *videoAssetLinks {
	s := &videoAssetLinks{assets: assets}
	if _, err := rand.Read(s.secret[:]); err != nil {
		panic(err)
	}
	return s
}
func (s *videoAssetLinks) sign(value string) []byte {
	h := hmac.New(sha256.New, s.secret[:])
	h.Write([]byte(value))
	return h.Sum(nil)
}
func (s *videoAssetLinks) link(ctx context.Context, base, id string) (string, error) {
	return s.linkFor(ctx, base, id, time.Hour)
}
func (s *videoAssetLinks) linkFor(ctx context.Context, base, id string, lifetime time.Duration) (string, error) {
	if lifetime <= 0 || lifetime > 2*time.Hour {
		return "", fmt.Errorf("素材签名有效期不合法")
	}
	if base == "" {
		return "", fmt.Errorf("参考素材需要管理员配置本项目的公网 HTTPS 素材地址；当前可使用文生视频")
	}
	u, err := workflowUser(ctx)
	if err != nil {
		return "", err
	}
	data, _ := json.Marshal(mediaGrant{u.ID, id, time.Now().Add(lifetime).Unix()})
	payload := base64.RawURLEncoding.EncodeToString(data)
	token := payload + "." + base64.RawURLEncoding.EncodeToString(s.sign(payload))
	return base + "/api/video-reference/file?token=" + token, nil
}
func (m *Module) RegisterPublicMediaRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/video-reference/file", m.svc.videoLinks.serve)
}
func (s *videoAssetLinks) serve(w http.ResponseWriter, r *http.Request) {
	token := r.URL.Query().Get("token")
	if len(token) > 2048 {
		http.NotFound(w, r)
		return
	}
	payload, sig, ok := strings.Cut(token, ".")
	signature, err := base64.RawURLEncoding.DecodeString(sig)
	if !ok || err != nil || !hmac.Equal(signature, s.sign(payload)) {
		http.NotFound(w, r)
		return
	}
	data, err := base64.RawURLEncoding.DecodeString(payload)
	var g mediaGrant
	if err != nil || json.Unmarshal(data, &g) != nil || g.User <= 0 || g.Expires <= time.Now().Unix() || g.Expires > time.Now().Add(2*time.Hour).Unix() || s.assets == nil {
		http.NotFound(w, r)
		return
	}
	ctx := ctxutil.WithCurrentUser(r.Context(), ctxutil.User{ID: g.User, Role: "user"})
	file, err := s.assets.ReadAsset(ctx, g.Asset)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	mediaType, _, parseErr := mime.ParseMediaType(file.Mime)
	if parseErr != nil || !safeReferenceMIME(mediaType) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", mediaType)
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; media-src 'self'; img-src 'self'")
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, "reference", time.Time{}, bytes.NewReader(file.Data))
}

func safeReferenceMIME(value string) bool {
	switch value {
	case "image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/bmp",
		"audio/mpeg", "audio/mp3", "audio/mp4", "audio/aac", "audio/wav", "audio/x-wav", "audio/flac", "audio/ogg", "audio/webm",
		"video/mp4", "video/webm", "video/quicktime":
		return true
	}
	return false
}
