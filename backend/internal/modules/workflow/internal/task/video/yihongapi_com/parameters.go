// Package yihong implements the documented YiHong /v1 video and upload APIs.
package yihong

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
)

const Protocol = "yihong-seedance"

// Model identifiers are case sensitive and include the spaces shown in the API documentation.
var Models = []string{
	"seedance2.5 super", "seedance-2.5-Muse", "seedance-2.0-mini-Muse",
	"seedance2.5 cheap", "seedance2.0 pro", "seedance2.0-OvO",
	"seedance-2.0-mini-deal", "seedance2.0 fast max", "seedance2.5 max", "seedance-2.5-max",
	"seedance-2.0-mini-super",
}

type specification struct {
	min, max, initial, images, audios, videos int
	allowed                                   []int
	resolution, timeField                     string
	ratios                                    []string
	audioToggle, camera                       bool
	fixedOutput, audioRequiresImage           bool
	promptMax                                 int
}

func spec(model string) (specification, bool) {
	s := specification{min: 5, max: 15, initial: 15, images: 9, resolution: "720p", timeField: "seconds",
		ratios: []string{"16:9", "9:16", "4:3", "3:4", "1:1", "21:9"}}
	switch model {
	case "seedance2.5 super":
		s.max, s.initial, s.images, s.audios, s.videos = 30, 5, 30, 10, 10
	case "seedance-2.5-Muse":
		s.max, s.initial, s.allowed, s.ratios = 30, 30, []int{5, 10, 15, 30}, s.ratios[:2]
	case "seedance-2.0-mini-Muse", "seedance2.0-OvO":
		s.ratios = s.ratios[:2]
	case "seedance2.5 cheap":
		s.min, s.max, s.images = 4, 30, 30
	case "seedance2.0 pro":
		s.min, s.audios = 4, 3
	case "seedance-2.0-mini-deal":
		s.max, s.initial, s.audios, s.resolution, s.ratios = 10, 10, 3, "480p", s.ratios[:5]
	case "seedance-2.0-mini-super":
		// The live catalog fixes 15s/720p and documents only ratio and media fields.
		// Omit duration/resolution on the wire rather than inventing a duration field.
		s.min, s.images, s.audios, s.ratios = 15, 3, 1, s.ratios[:2]
		s.fixedOutput, s.audioRequiresImage = true, true
	case "seedance2.0 fast max", "seedance2.5 max":
		s.min, s.images, s.ratios, s.audioToggle = 15, 10, s.ratios[:5], true
		if model == "seedance2.5 max" {
			s.resolution = "480p"
		}
	case "seedance-2.5-max":
		s.min, s.max, s.initial, s.images, s.timeField, s.camera, s.promptMax = 30, 30, 30, 30, "duration", true, 6000
	default:
		return s, false
	}
	return s, true
}

func Modes(model string) []contract.VideoModeDTO {
	s, ok := spec(model)
	if !ok {
		return nil
	}
	m := contract.VideoModeDTO{ID: "text", Name: "文生视频", Workflow: model,
		DurationMin: s.min, DurationMax: s.max, DurationDefault: s.initial, DurationOptions: s.allowed,
		Resolutions: []string{s.resolution}, AspectRatios: s.ratios, PromptMax: s.promptMax, GenerateAudio: s.audioToggle}
	if s.camera {
		m.CameraMovements = []string{"auto", "fixed"}
	}
	omni := m
	omni.ID, omni.Name, omni.ImageMax, omni.AudioMax, omni.VideoMax = "omni", "参考素材", s.images, s.audios, s.videos
	result := []contract.VideoModeDTO{m, omni}
	if model == "seedance2.5 super" {
		first := m
		first.ID, first.Name, first.ImageMin, first.ImageMax = "first", "首帧", 1, 1
		frames := first
		frames.ID, frames.Name, frames.ImageMin, frames.ImageMax = "frames", "首尾帧", 2, 2
		result = append(result, first, frames)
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
		if mode != m.ID {
			continue
		}
		if p.DurationSec != 0 && (p.DurationSec < m.DurationMin || p.DurationSec > m.DurationMax || len(m.DurationOptions) > 0 && !slices.Contains(m.DurationOptions, p.DurationSec)) {
			return m, fmt.Errorf("%s 不支持 %d 秒，请从此模型的时长选项中选择", model, p.DurationSec)
		}
		if p.Resolution != "" && !slices.Contains(m.Resolutions, p.Resolution) {
			return m, fmt.Errorf("%s 仅支持 %s", model, strings.Join(m.Resolutions, "/"))
		}
		if p.AspectRatio != "" && !slices.Contains(m.AspectRatios, p.AspectRatio) {
			return m, fmt.Errorf("%s 不支持所选画幅", model)
		}
		if p.Seed != nil {
			return m, fmt.Errorf("易红 Seedance 不支持 Seed 参数")
		}
		if p.GenerateAudio != nil && !m.GenerateAudio {
			return m, fmt.Errorf("此模型不支持声音开关")
		}
		if p.CameraMovement != "" && !slices.Contains(m.CameraMovements, p.CameraMovement) {
			return m, fmt.Errorf("此模型不支持所选运镜方式")
		}
		if (mode == "first" || mode == "frames") && p.FirstFrameAssetID == "" {
			return m, fmt.Errorf("请选择首帧")
		}
		if mode == "frames" && p.LastFrameAssetID == "" {
			return m, fmt.Errorf("请选择尾帧")
		}
		return m, nil
	}
	return contract.VideoModeDTO{}, fmt.Errorf("不支持的易红 Seedance 模型或生成模式")
}

// A typed whitelist keeps undocumented fields out of requests, including zero-value options.
type submitRequest struct {
	Model          string      `json:"model"`
	Prompt         string      `json:"prompt"`
	Seconds        int         `json:"seconds,omitempty"`
	Duration       int         `json:"duration,omitempty"`
	Resolution     string      `json:"resolution,omitempty"`
	Ratio          string      `json:"ratio"`
	Images         []string    `json:"image_urls,omitempty"`
	Videos         []string    `json:"video_urls,omitempty"`
	Audios         []string    `json:"audio_urls,omitempty"`
	Media          []mediaItem `json:"media,omitempty"`
	GenerateAudio  *bool       `json:"generate_audio,omitempty"`
	CameraMovement string      `json:"camera_movement,omitempty"`
}
type mediaItem struct {
	Type string `json:"type"`
	URL  string `json:"url"`
}

var imageLabel = regexp.MustCompile(`【图片([0-9]+)】`)

func prepare(model string, req contract.VideoRequestDTO) (submitRequest, contract.VideoRequestDTO, error) {
	m, err := parameters(model, req.Params)
	if err != nil {
		return submitRequest{}, req, err
	}
	s, _ := spec(model)
	b := submitRequest{Model: model, Prompt: strings.TrimSpace(req.Prompt), Resolution: req.Params.Resolution, Ratio: req.Params.AspectRatio, GenerateAudio: req.Params.GenerateAudio, CameraMovement: req.Params.CameraMovement}
	if b.Prompt == "" {
		return b, req, fmt.Errorf("请填写视频提示词")
	}
	if m.PromptMax > 0 && utf8.RuneCountInString(b.Prompt) > m.PromptMax {
		return b, req, fmt.Errorf("此模型提示词最多 %d 字", m.PromptMax)
	}
	if model == "seedance2.0-OvO" {
		b.Prompt = imageLabel.ReplaceAllString(b.Prompt, "@Image${1}")
	}
	seconds := req.Params.DurationSec
	if seconds == 0 {
		seconds = s.initial
	}
	if s.timeField == "duration" {
		b.Duration = seconds
	} else {
		b.Seconds = seconds
	}
	if b.Resolution == "" {
		b.Resolution = s.resolution
	}
	// Preserve effective output parameters for usage receipts even when the API
	// fixes them internally and does not need them in its request body.
	req.Params.DurationSec = seconds
	if s.fixedOutput {
		b.Seconds, b.Duration, b.Resolution = 0, 0, ""
	}
	if b.Ratio == "" {
		b.Ratio = s.ratios[0]
	}
	if m.ID == "first" || m.ID == "frames" {
		images := req.Images
		req.Images = nil
		ids := []string{req.Params.FirstFrameAssetID}
		if m.ID == "frames" {
			ids = append(ids, req.Params.LastFrameAssetID)
		}
		for _, id := range ids {
			i := slices.IndexFunc(images, func(v contract.MediaInputDTO) bool { return v.AssetID == id })
			if i < 0 {
				return b, req, fmt.Errorf("所选参考帧不可用")
			}
			req.Images = append(req.Images, images[i])
		}
	}
	if len(req.Images) < m.ImageMin || len(req.Images) > m.ImageMax || len(req.Audios) > m.AudioMax || len(req.Videos) > m.VideoMax {
		return b, req, fmt.Errorf("参考素材超限：当前模式最多 %d 张图、%d 段音频、%d 段视频", m.ImageMax, m.AudioMax, m.VideoMax)
	}
	if s.audioRequiresImage && len(req.Audios) > 0 && len(req.Images) == 0 {
		return b, req, fmt.Errorf("%s 的参考音频必须同时搭配参考图", model)
	}
	total := 0
	for _, group := range []struct {
		items []contract.MediaInputDTO
		kind  string
	}{{req.Images, "image"}, {req.Audios, "audio"}, {req.Videos, "video"}} {
		for _, item := range group.items {
			if len(item.Data) == 0 {
				if _, err := netguard.PublicHTTPSURL(item.URL); err != nil {
					return b, req, fmt.Errorf("参考素材缺少文件或公网 HTTPS 链接")
				}
				continue
			}
			limit := 100 << 20
			if group.kind == "image" && model == "seedance-2.5-max" {
				limit = 25 << 20
			}
			if len(item.Data) > limit {
				return b, req, fmt.Errorf("参考素材超过单文件大小限制")
			}
			if !validMediaType(group.kind, item.Mime) {
				return b, req, fmt.Errorf("易红不支持参考素材格式 %s", item.Mime)
			}
			total += len(item.Data)
			if total > 250<<20 {
				return b, req, fmt.Errorf("本次参考素材合计不能超过 250MB")
			}
		}
	}
	return b, req, nil
}

func validMediaType(kind, mime string) bool {
	mime = strings.ToLower(strings.TrimSpace(strings.Split(mime, ";")[0]))
	switch kind {
	case "image":
		return slices.Contains([]string{"image/png", "image/jpeg", "image/webp"}, mime)
	case "video":
		return slices.Contains([]string{"video/mp4", "video/quicktime"}, mime)
	case "audio":
		return slices.Contains([]string{"audio/mpeg", "audio/mp3", "audio/aac", "audio/mp4", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/flac", "audio/x-flac", "audio/ogg", "application/ogg"}, mime)
	}
	return false
}
