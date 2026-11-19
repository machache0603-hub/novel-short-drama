package asset

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	"image/png"
	"net/http"
	"strconv"
	"time"

	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/response"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	maxPreviewInputBytes = 64 << 20
	maxPreviewPixels     = 24 << 20
	maxPreviewDimension  = 32768
)

var (
	errPreviewSize  = errs.InvalidParam(70009, "预览尺寸仅支持 256、512、1024 或 2048")
	errPreviewImage = errs.InvalidParam(70010, "此文件无法生成图片预览，请打开原文件查看")
)

// previewFile is a disposable derivative; it is never written to the asset
// repository and can never replace File's original bytes or asset identity.
type previewFile struct {
	data           []byte
	mime           string
	etag           string
	modified       time.Time
	originalWidth  int
	originalHeight int
	version        string
	duration       float64
}

type previewService interface {
	Preview(context.Context, string, int) (*previewFile, error)
}

func (s *service) Preview(ctx context.Context, id string, size int) (*previewFile, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return nil, err
	}
	if size != 256 && size != 512 && size != 1024 && size != 2048 {
		return nil, errPreviewSize
	}
	// This owner-scoped lookup is mandatory even on a cache hit or a conditional
	// request: an old ETag is not authorization, and deleted assets must disappear.
	e, err := s.repo.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	if e.IsDir || (e.Kind != "img" && e.Kind != "video") || e.Size <= 0 || (e.Kind == "img" && e.Size > maxPreviewInputBytes) {
		return nil, errPreviewImage
	}
	u, _ := ctxutil.CurrentUser(ctx)
	key := previewKey{owner: u.ID, id: e.ID, version: contentRevision(e), bytes: e.Size, size: size}
	variant := fmt.Sprintf("preview-%d", size)
	var cached, poster *derivativeRecord
	var prepare func() error
	if e.Kind == "video" {
		prepare = func() error {
			cached, _ = s.derived.read(ctx, u.ID, id, key.version, variant)
			if cached != nil && len(cached.Data) > 0 {
				return nil
			}
			p, err := s.media.ensure(ctx, id)
			if err != nil {
				return err
			}
			if p.Version != key.version {
				return errPreviewImage
			}
			poster = &p
			return nil
		}
	}
	return s.previews.loadPrepared(ctx, key, prepare, func() (*previewFile, error) {
		if cached == nil {
			cached, _ = s.derived.read(ctx, u.ID, id, key.version, variant)
		}
		if cached != nil && len(cached.Data) > 0 {
			return &previewFile{data: cached.Data, mime: cached.Mime, etag: cached.ETag, modified: e.UpdatedAt, originalWidth: cached.Width, originalHeight: cached.Height, version: key.version, duration: cached.Duration}, nil
		}
		var data []byte
		var ow, oh int
		var duration float64
		if e.Kind == "video" {
			data = poster.Data
			ow, oh = poster.Width, poster.Height
			duration = poster.Duration
		} else {
			// Pair bytes and version under the upload lock; never poison an old key.
			dto, raw, fileErr := s.File(ctx, id)
			if fileErr != nil {
				return nil, fileErr
			}
			if dto.ContentVersion != key.version {
				return nil, errPreviewImage
			}
			data = raw
		}
		if len(data) == 0 || len(data) > maxPreviewInputBytes {
			return nil, errPreviewImage
		}
		p, err := makeImagePreview(data, size)
		if err != nil {
			return nil, err
		}
		p.modified = e.UpdatedAt
		p.version = key.version
		p.duration = duration
		if ow > 0 {
			p.originalWidth, p.originalHeight = ow, oh
		}
		// The revision participates even if two different originals happen to
		// yield identical small previews (for example, changing only fine detail).
		p.etag = fmt.Sprintf("\"preview-v2-%x-%x\"", sha256.Sum256(p.data), sha256.Sum256([]byte(key.version)))
		s.derived.write(ctx, u.ID, id, variant, derivativeRecord{Version: key.version, Data: p.data, Mime: p.mime, ETag: p.etag, Width: p.originalWidth, Height: p.originalHeight, Duration: duration})
		return p, nil
	})
}

// ImagePreview 供组装层读取本人图片或视频封面的缩略图（与预览接口同一权限、缓存和派生存储），
// 只返回缩略图字节，不读取或改变原文件。
func (s *service) ImagePreview(ctx context.Context, id string, size int) (string, []byte, error) {
	p, err := s.Preview(ctx, id, size)
	if err != nil {
		return "", nil, err
	}
	return p.mime, p.data, nil
}

func makeImagePreview(data []byte, size int) (*previewFile, error) {
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > maxPreviewDimension || cfg.Height > maxPreviewDimension || int64(cfg.Width)*int64(cfg.Height) > maxPreviewPixels {
		return nil, errPreviewImage
	}
	if format != "jpeg" && format != "png" && format != "gif" && format != "webp" {
		return nil, errPreviewImage
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, errPreviewImage
	}
	w, h := cfg.Width, cfg.Height
	if w > size || h > size {
		if w >= h {
			h = max(1, (h*size+w/2)/w)
			w = size
		} else {
			w = max(1, (w*size+h/2)/h)
			h = size
		}
	}
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	// GIF Decode returns only the first frame. Scale its logical canvas, not
	// only the frame rectangle, to preserve the original content's geometry.
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, image.Rect(0, 0, cfg.Width, cfg.Height), draw.Src, nil)
	orientation := jpegOrientation(data)
	dst = orientPreview(dst, orientation)
	ow, oh := cfg.Width, cfg.Height
	if orientation >= 5 {
		ow, oh = oh, ow
	}
	var out bytes.Buffer
	mime := "image/png"
	if dst.Opaque() {
		mime = "image/jpeg"
		err = jpeg.Encode(&out, dst, &jpeg.Options{Quality: 85})
	} else {
		err = (&png.Encoder{CompressionLevel: png.BestSpeed}).Encode(&out, dst)
	}
	if err != nil {
		return nil, errPreviewImage
	}
	return &previewFile{data: out.Bytes(), mime: mime, originalWidth: ow, originalHeight: oh}, nil
}

func (h *handler) preview(w http.ResponseWriter, r *http.Request) {
	// Cache failures neither at a shared proxy nor in the authenticated browser.
	w.Header().Set("Cache-Control", "private, no-store")
	size := 512
	if raw := r.URL.Query().Get("size"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil {
			response.Error(w, errPreviewSize)
			return
		}
		size = parsed
	}
	svc, ok := h.svc.(previewService)
	if !ok {
		response.Error(w, errPreviewImage)
		return
	}
	p, err := svc.Preview(r.Context(), r.PathValue("id"), size)
	if err != nil {
		response.Error(w, err)
		return
	}
	w.Header().Set("Content-Type", p.mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	w.Header().Set("Cache-Control", "private, no-cache")
	w.Header().Add("Vary", "Cookie")
	w.Header().Add("Vary", "Authorization")
	w.Header().Set("ETag", p.etag)
	w.Header().Set("X-Asset-Version", p.version)
	if p.duration > 0 {
		w.Header().Set("X-Media-Duration", strconv.FormatFloat(p.duration, 'f', 3, 64))
	}
	w.Header().Set("X-Original-Width", strconv.Itoa(p.originalWidth))
	w.Header().Set("X-Original-Height", strconv.Itoa(p.originalHeight))
	// Last-Modified has only second precision. Require our precise ETag for
	// validation so an overwrite within the same second cannot produce a 304.
	request := r.Clone(r.Context())
	request.Header.Del("If-Modified-Since")
	http.ServeContent(w, request, "preview", p.modified, bytes.NewReader(p.data))
}
