package asset

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"backend/internal/pkg/ctxutil"
)

// A single decoder per application instance. Queues contain identities, not
// originals. Overflow is harmless: old/overflowed videos are prepared on demand.
type mediaJob struct {
	ctx   context.Context
	id    string
	owner int64
}
type mediaProcessor struct {
	svc     *service
	gate    chan struct{}
	mu      sync.Mutex
	jobs    []mediaJob
	running bool
}

func newMediaProcessor(s *service) *mediaProcessor {
	return &mediaProcessor{svc: s, gate: make(chan struct{}, 1)}
}
func (p *mediaProcessor) enqueue(ctx context.Context, id string) {
	u, ok := ctxutil.CurrentUser(ctx)
	if !ok {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.jobs) >= 128 {
		return
	}
	for _, j := range p.jobs {
		if j.owner == u.ID && j.id == id {
			return
		}
	}
	p.jobs = append(p.jobs, mediaJob{context.WithoutCancel(ctx), id, u.ID})
	if !p.running {
		p.running = true
		go p.drain()
	}
}
func (p *mediaProcessor) drain() {
	for {
		p.mu.Lock()
		if len(p.jobs) == 0 {
			p.running = false
			p.mu.Unlock()
			return
		}
		job := p.jobs[0]
		p.jobs = p.jobs[1:]
		p.mu.Unlock()
		ctx, cancel := context.WithTimeout(job.ctx, 90*time.Second)
		_, _ = p.ensure(ctx, job.id)
		cancel()
	}
}
func (p *mediaProcessor) ensure(ctx context.Context, id string) (derivativeRecord, error) {
	// Include queue wait in the deadline, and let reusable posters bypass a
	// slow unrelated extraction altogether.
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	e, err := p.svc.repo.Get(ctx, id)
	if err != nil {
		return derivativeRecord{}, err
	}
	u, _ := ctxutil.CurrentUser(ctx)
	if record, ok := p.svc.derived.read(ctx, u.ID, id, contentRevision(e), "poster"); ok {
		return *record, nil
	}
	select {
	case p.gate <- struct{}{}:
		defer func() { <-p.gate }()
	case <-ctx.Done():
		return derivativeRecord{}, ctx.Err()
	}
	e, err = p.svc.repo.Get(ctx, id)
	if err != nil {
		return derivativeRecord{}, err
	}
	version := contentRevision(e)
	if record, ok := p.svc.derived.read(ctx, u.ID, id, version, "poster"); ok {
		return *record, nil
	}
	if e.Kind != "video" && e.Kind != "audio" || e.Size <= 0 || e.Size > 256<<20 {
		return derivativeRecord{}, errPreviewImage
	}
	dto, data, err := p.svc.File(ctx, id)
	if err != nil {
		return derivativeRecord{}, err
	}
	if dto.ContentVersion != version {
		return derivativeRecord{}, errPreviewImage
	}
	dir, err := os.MkdirTemp("", "mojian-poster-")
	if err != nil {
		return derivativeRecord{}, err
	}
	defer os.RemoveAll(dir)
	input := filepath.Join(dir, "source")
	if err = os.WriteFile(input, data, 0600); err != nil {
		return derivativeRecord{}, err
	}
	data = nil
	// No network protocols or playlist/demuxer indirection for untrusted media.
	base := []string{"-v", "error", "-max_alloc", "134217728", "-probesize", "8388608", "-analyzeduration", "5000000", "-threads", "1", "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm,avi,mp3,wav,flac,ogg,aac"}
	args := append(append([]string{}, base...), "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", input)
	var info struct {
		Format struct {
			Duration string `json:"duration"`
		} `json:"format"`
		Streams []struct {
			Type   string `json:"codec_type"`
			Width  int    `json:"width"`
			Height int    `json:"height"`
		} `json:"streams"`
	}
	probe := exec.CommandContext(ctx, "ffprobe", args...)
	var output limitedMediaOutput
	probe.Stdout = &output
	if err = probe.Run(); err != nil || json.Unmarshal(output.Bytes(), &info) != nil {
		return derivativeRecord{}, errPreviewImage
	}
	r := derivativeRecord{Version: version, Mime: "image/jpeg"}
	r.Duration, _ = strconv.ParseFloat(info.Format.Duration, 64)
	if math.IsNaN(r.Duration) || math.IsInf(r.Duration, 0) || r.Duration < 0 {
		r.Duration = 0
	}
	for _, stream := range info.Streams {
		if stream.Type == "video" {
			r.Width, r.Height = stream.Width, stream.Height
			break
		}
	}
	if e.Kind == "video" {
		if r.Width <= 0 || r.Height <= 0 || int64(r.Width)*int64(r.Height) > 40<<20 {
			return derivativeRecord{}, errPreviewImage
		}
		output.Reset()
		args = append(append([]string{}, base...), "-threads", "1", "-i", input, "-an", "-frames:v", "1", "-vf", "scale=1024:1024:force_original_aspect_ratio=decrease", "-threads", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1")
		cmd := exec.CommandContext(ctx, "ffmpeg", args...)
		cmd.Stdout = &output
		if err = cmd.Run(); err != nil {
			return derivativeRecord{}, errPreviewImage
		}
		r.Data = append([]byte(nil), output.Bytes()...)
	}
	p.svc.derived.write(ctx, u.ID, id, "poster", r)
	meta := r
	meta.Data = nil
	p.svc.derived.write(ctx, u.ID, id, "media", meta)
	return r, nil
}

type limitedMediaOutput struct{ bytes.Buffer }

func (b *limitedMediaOutput) Write(data []byte) (int, error) {
	if b.Len()+len(data) > 4<<20 {
		return 0, fmt.Errorf("media metadata too large")
	}
	return b.Buffer.Write(data)
}
