package asset

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"backend/internal/pkg/objectstore"
)

type readSeekCloser interface {
	io.ReadSeeker
	io.Closer
}
type memorySource struct{ *bytes.Reader }

func (memorySource) Close() error { return nil }

type objectStream struct {
	ctx                context.Context
	store              objectstore.Store
	key                string
	size, offset       int64
	body               io.ReadCloser
	bodyOffset         int64
	hintStart, hintEnd int64
	closed             bool
}

func (s *objectStream) Close() error {
	s.closed = true
	if s.body != nil {
		return s.body.Close()
	}
	return nil
}

func (s *objectStream) Seek(offset int64, whence int) (int64, error) {
	if s.closed {
		return 0, errors.New("closed asset stream")
	}
	next := offset
	switch whence {
	case io.SeekStart:
	case io.SeekCurrent:
		next += s.offset
	case io.SeekEnd:
		next += s.size
	default:
		return 0, errors.New("invalid seek origin")
	}
	if next < 0 || next > s.size {
		return 0, errors.New("invalid asset offset")
	}
	s.offset = next
	return next, nil
}

func (s *objectStream) Read(p []byte) (int, error) {
	if s.closed {
		return 0, errors.New("closed asset stream")
	}
	if err := s.ctx.Err(); err != nil {
		return 0, err
	}
	if len(p) == 0 {
		return 0, nil
	}
	if s.offset >= s.size {
		return 0, io.EOF
	}
	if s.body != nil && s.bodyOffset != s.offset {
		s.body.Close()
		s.body = nil
	}
	if s.body == nil {
		end := s.size
		if s.offset >= s.hintStart && s.offset < s.hintEnd {
			end = s.hintEnd
		}
		body, err := s.store.OpenRange(s.ctx, s.key, s.offset, end-s.offset)
		if err != nil {
			return 0, err
		}
		s.body = body
		s.bodyOffset = s.offset
	}
	n, err := s.body.Read(p)
	s.offset += int64(n)
	s.bodyOffset += int64(n)
	return n, err
}

// Open the normal GET/single-range stream before sending success headers, so
// authentication/network errors become an HTTP error, not a truncated 200.
// ServeContent can seek to determine size without discarding this unread body.
func (s *objectStream) prepare(r *http.Request) error {
	if r.Method != http.MethodGet || s.size == 0 {
		return nil
	}
	for _, h := range []string{"If-Range", "If-Match", "If-None-Match", "If-Modified-Since", "If-Unmodified-Since"} {
		if r.Header.Get(h) != "" {
			return nil
		}
	}
	start, end := int64(0), s.size
	if r.Header.Get("Range") != "" {
		if s.hintEnd <= s.hintStart {
			return nil
		}
		start, end = s.hintStart, s.hintEnd
	}
	body, err := s.store.OpenRange(s.ctx, s.key, start, end-start)
	if err != nil {
		return err
	}
	s.body, s.bodyOffset = body, start
	return nil
}

// ServeContent retains its standard multipart/conditional/range validation.
// The common single-range request also bounds the upstream OSS response.
func (s *objectStream) rangeHint(r *http.Request) {
	if r.Header.Get("If-Range") != "" {
		return
	}
	raw := r.Header.Get("Range")
	if !strings.HasPrefix(raw, "bytes=") || strings.Contains(raw, ",") {
		return
	}
	start, end, ok := strings.Cut(strings.TrimSpace(strings.TrimPrefix(raw, "bytes=")), "-")
	if !ok {
		return
	}
	if start == "" {
		n, err := strconv.ParseInt(end, 10, 64)
		if err != nil || n <= 0 {
			return
		}
		if n > s.size {
			n = s.size
		}
		s.hintStart, s.hintEnd = s.size-n, s.size
		return
	}
	a, err := strconv.ParseInt(start, 10, 64)
	if err != nil || a < 0 || a >= s.size {
		return
	}
	b := s.size - 1
	if end != "" {
		b, err = strconv.ParseInt(end, 10, 64)
		if err != nil || b < a {
			return
		}
	}
	if b >= s.size {
		b = s.size - 1
	}
	s.hintStart, s.hintEnd = a, b+1
}

func (r *objectRepository) OpenContent(ctx context.Context, id string) (assetEntity, readSeekCloser, string, error) {
	e, err := r.entry(ctx, id)
	if err != nil {
		return assetEntity{}, nil, "", err
	}
	if e.Key == "" {
		data, err := r.read(ctx, e)
		if err != nil {
			return assetEntity{}, nil, "", err
		}
		return e.Entity, memorySource{bytes.NewReader(data)}, fmt.Sprintf("%x", sha256.Sum256(data)), nil
	}
	return e.Entity, &objectStream{ctx: ctx, store: r.objects, key: e.Key, size: e.Entity.Size}, e.SHA256, nil
}

func (s *service) openRaw(ctx context.Context, id string) (AssetDTO, readSeekCloser, string, error) {
	if err := requireAssetOwner(ctx); err != nil {
		return AssetDTO{}, nil, "", err
	}
	if repo, ok := s.repo.(interface {
		OpenContent(context.Context, string) (assetEntity, readSeekCloser, string, error)
	}); ok {
		e, body, hash, err := repo.OpenContent(ctx, id)
		return toDTO(e), body, hash, err
	}
	dto, data, err := s.File(ctx, id)
	if err != nil {
		return AssetDTO{}, nil, "", err
	}
	return dto, memorySource{bytes.NewReader(data)}, fmt.Sprintf("%x", sha256.Sum256(data)), nil
}

func openServiceRaw(ctx context.Context, svc Service, id string) (AssetDTO, readSeekCloser, string, error) {
	if streamer, ok := svc.(interface {
		openRaw(context.Context, string) (AssetDTO, readSeekCloser, string, error)
	}); ok {
		return streamer.openRaw(ctx, id)
	}
	dto, data, err := svc.File(ctx, id)
	if err != nil {
		return AssetDTO{}, nil, "", err
	}
	return dto, memorySource{bytes.NewReader(data)}, fmt.Sprintf("%x", sha256.Sum256(data)), nil
}
