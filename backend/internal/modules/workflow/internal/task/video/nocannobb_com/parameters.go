package videotasks

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
	"context"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"
)

const Protocol = "unified-video-tasks"

var Models = []string{
	"seedance-2.0", "seedance-2.0-fast", "seedance-2.0-mini", "seedance-2.5",
	"seedance-2.0-c", "seedance-2.0-z", "seedance-2.0-fast-z", "seedance-2.0-mini-z", "seedance-2.5-z",
	"grok-video-3-y", "minimax-h3", "happyhorse-1.0", "wan3.0-video",
}

var ratios = []string{"16:9", "9:16", "3:4", "4:3", "1:1", "21:9", "adaptive"}

func Modes(model string) []contract.VideoModeDTO {
	if !slices.Contains(Models, model) {
		return nil
	}
	duration, images, media := 15, 9, 3
	minDuration := 4
	if strings.HasPrefix(model, "seedance-2.5") {
		duration, images, media = 30, 30, 10
	}
	if model == "grok-video-3-y" {
		minDuration, duration, images, media = 6, 30, 7, 0
	}
	if model == "minimax-h3" || model == "happyhorse-1.0" {
		images, media = 7, 0
	}
	if model == "wan3.0-video" {
		minDuration, duration, images, media = 2, 30, 9, 5
	}
	resolutions := []string{"480p", "720p"}
	if model == "grok-video-3-y" {
		resolutions = []string{"720p"}
	}
	if model == "minimax-h3" || model == "happyhorse-1.0" {
		resolutions = []string{"720p", "1080p"}
	}
	if model == "wan3.0-video" {
		resolutions = []string{"480p", "720p", "1080p"}
	}
	if slices.Contains([]string{"seedance-2.0", "seedance-2.0-c", "seedance-2.0-z"}, model) {
		resolutions = append(resolutions, "1080p", "4k")
	}
	base := contract.VideoModeDTO{Workflow: model, DurationMin: minDuration, DurationMax: duration, PromptMax: 200000, Resolutions: resolutions, AspectRatios: ratios}
	text := base
	text.ID = "text"
	text.Name = "文生视频"
	omni := base
	omni.ID = "omni"
	omni.Name = "全能参考"
	omni.ImageMax = images
	omni.VideoMax = media
	omni.AudioMax = media
	first := base
	first.ID = "first"
	first.Name = "首帧"
	first.ImageMin = 1
	first.ImageMax = 1
	result := []contract.VideoModeDTO{text, omni, first}
	if strings.HasPrefix(model, "seedance-2.5") || model == "seedance-2.0-c" || strings.HasSuffix(model, "-z") {
		frames := first
		frames.ID = "frames"
		frames.Name = "首尾帧"
		frames.ImageMin = 2
		frames.ImageMax = 2
		result = append(result, frames)
	}
	return result
}

func (s *service) Modes() ([]contract.VideoModeDTO, string) { return Modes(s.model), "text" }
func (s *service) ValidateParams(ctx context.Context, p contract.VideoParamsDTO) error {
	if err := s.ValidateConfig(ctx); err != nil {
		return err
	}
	_, err := parameters(s.model, p)
	return err
}
func parameters(model string, p contract.VideoParamsDTO) (contract.VideoModeDTO, error) {
	mode := p.Mode
	if mode == "" {
		mode = "text"
	}
	for _, m := range Modes(model) {
		if m.ID != mode {
			continue
		}
		if p.DurationSec != 0 && (p.DurationSec < m.DurationMin || p.DurationSec > m.DurationMax) {
			return m, fmt.Errorf("此模型时长支持 %d～%d 秒", m.DurationMin, m.DurationMax)
		}
		if model == "grok-video-3-y" && p.DurationSec != 0 && !slices.Contains([]int{6, 10, 12, 16, 20, 25, 30}, p.DurationSec) {
			return m, fmt.Errorf("Grok 视频时长只能是 6/10/12/16/20/25/30 秒")
		}
		if p.Resolution != "" && !slices.Contains(m.Resolutions, p.Resolution) {
			return m, fmt.Errorf("此模型不支持所选分辨率")
		}
		if p.AspectRatio != "" && !slices.Contains(m.AspectRatios, p.AspectRatio) {
			return m, fmt.Errorf("此模式画幅支持 %s", strings.Join(m.AspectRatios, "/"))
		}
		if p.Seed != nil {
			return m, fmt.Errorf("统一视频接口未开放 Seed 参数")
		}
		if (mode == "first" || mode == "frames") && p.FirstFrameAssetID == "" {
			return m, fmt.Errorf("请选择首帧")
		}
		if mode == "frames" && p.LastFrameAssetID == "" {
			return m, fmt.Errorf("请选择尾帧")
		}
		return m, nil
	}
	return contract.VideoModeDTO{}, fmt.Errorf("不支持的统一视频模型或模式")
}

type submitRequest struct {
	Model       string   `json:"model"`
	Prompt      string   `json:"prompt"`
	Duration    int      `json:"duration"`
	Resolution  string   `json:"resolution"`
	AspectRatio string   `json:"aspect_ratio"`
	Image       string   `json:"image,omitempty"`
	ImageTail   string   `json:"image_tail,omitempty"`
	Images      []string `json:"images,omitempty"`
	Video       any      `json:"video,omitempty"`
	Audio       any      `json:"audio,omitempty"`
}

func prepare(model string, req contract.VideoRequestDTO) (submitRequest, error) {
	m, err := parameters(model, req.Params)
	if err != nil {
		return submitRequest{}, err
	}
	b := submitRequest{Model: model, Prompt: strings.TrimSpace(req.Prompt), Duration: req.Params.DurationSec, Resolution: req.Params.Resolution, AspectRatio: req.Params.AspectRatio}
	if b.Prompt == "" || utf8.RuneCountInString(b.Prompt) > m.PromptMax {
		return b, fmt.Errorf("请填写有效的视频提示词（最多 200000 字）")
	}
	if b.Duration == 0 {
		b.Duration = 5
		if model == "grok-video-3-y" {
			b.Duration = 6
		}
	}
	if b.Resolution == "" {
		b.Resolution = "720p"
	}
	if b.AspectRatio == "" {
		b.AspectRatio = m.AspectRatios[0]
	}
	images := req.Images
	if m.ID == "first" || m.ID == "frames" {
		images = nil
		ids := []string{req.Params.FirstFrameAssetID}
		if m.ID == "frames" {
			ids = append(ids, req.Params.LastFrameAssetID)
		}
		for _, id := range ids {
			i := slices.IndexFunc(req.Images, func(v contract.MediaInputDTO) bool { return v.AssetID == id })
			if i < 0 {
				return b, fmt.Errorf("所选帧不可用")
			}
			images = append(images, req.Images[i])
		}
	}
	if len(images) < m.ImageMin || len(images) > m.ImageMax || len(req.Videos) > m.VideoMax || len(req.Audios) > m.AudioMax {
		return b, fmt.Errorf("参考素材数量超出当前模式范围")
	}
	if len(req.Audios) > 0 && model == "grok-video-3-y" {
		return b, fmt.Errorf("Grok 不支持参考音频")
	}
	urls := func(items []contract.MediaInputDTO) ([]string, error) {
		out := []string{}
		for _, v := range items {
			if _, e := netguard.PublicHTTPSURL(v.URL); e != nil {
				return nil, fmt.Errorf("参考素材需要有效的公网 HTTPS 临时链接")
			}
			out = append(out, v.URL)
		}
		return out, nil
	}
	im, e := urls(images)
	if e != nil {
		return b, e
	}
	vs, e := urls(req.Videos)
	if e != nil {
		return b, e
	}
	as, e := urls(req.Audios)
	if e != nil {
		return b, e
	}
	if m.ID == "first" || m.ID == "frames" {
		b.Image = im[0]
		if len(im) > 1 {
			b.ImageTail = im[1]
		}
	} else {
		b.Images = im
	}
	if len(vs) == 1 {
		b.Video = vs[0]
	} else if len(vs) > 1 {
		b.Video = vs
	}
	if len(as) == 1 {
		b.Audio = as[0]
	} else if len(as) > 1 {
		b.Audio = as
	}
	return b, nil
}
