package seedance

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
	"context"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"
)

const Protocol = "seedance-video-tasks"

// Models is kept for backwards compatibility with old workflows. New admin
// configuration must use SupportedModels, which are the current xuetianai IDs.
var Models = []string{"seedance-2.0", "seedance-2.0-fast", "seedance-2.0-mini", "seedance-2.5", "seedance-2.0-c", "seedance-2.0-z", "seedance-2.0-fast-z", "seedance-2.0-mini-z", "seedance-2.5-z"}
var SupportedModels = []string{"seedance-2.0-guanfang", "seedance-2.5-guanfang"}
var ratios = []string{"16:9", "9:16", "3:4", "4:3", "1:1", "21:9", "adaptive"}

func Modes(model string) []contract.VideoModeDTO {
	if !slices.Contains(Models, model) && !slices.Contains(SupportedModels, model) {
		return nil
	}
	duration, images, media := 15, 9, 3
	if model == "seedance-2.5-guanfang" {
		duration, images, media = 30, 30, 10
	}
	if model == "seedance-2.0-guanfang" {
		duration, images, media = 15, 9, 3
	}
	if strings.HasPrefix(model, "seedance-2.5") {
		duration, images, media = 30, 30, 10
	}
	resolutions := []string{"480p", "720p"}
	if slices.Contains([]string{"seedance-2.0", "seedance-2.0-c", "seedance-2.0-z"}, model) {
		resolutions = append(resolutions, "1080p", "4k")
	}
	base := contract.VideoModeDTO{Workflow: model, DurationMin: 4, DurationMax: duration, PromptMax: 200000, Resolutions: resolutions, AspectRatios: ratios}
	text := base
	text.ID = "text"
	text.Name = "文生视频"
	omni := base
	omni.ID = "omni"
	omni.Name = "全能参考"
	omni.ImageMax = images
	omni.VideoMax = media
	omni.AudioMax = media
	if model == "seedance-2.0-c" {
		omni.TotalMediaMax = 12
	}
	first := base
	first.ID = "first"
	first.Name = "首帧"
	first.ImageMin = 1
	first.ImageMax = 1
	if strings.HasPrefix(model, "seedance-2.5") {
		first.AspectRatios = []string{"adaptive"}
	}
	result := []contract.VideoModeDTO{text, omni, first}
	if model == "seedance-2.5-guanfang" || strings.HasPrefix(model, "seedance-2.5") || model == "seedance-2.0-c" || strings.HasSuffix(model, "-z") {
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
		if m.ID == mode {
			if p.DurationSec != 0 && (p.DurationSec < 4 || p.DurationSec > m.DurationMax) {
				return m, fmt.Errorf("此模型时长支持 4～%d 秒", m.DurationMax)
			}
			if p.Resolution != "" && !slices.Contains(m.Resolutions, p.Resolution) {
				return m, fmt.Errorf("此模型不支持所选分辨率")
			}
			if p.AspectRatio != "" && !slices.Contains(m.AspectRatios, p.AspectRatio) {
				return m, fmt.Errorf("此模式画幅支持 %s", strings.Join(m.AspectRatios, "/"))
			}
			if p.Seed != nil {
				return m, fmt.Errorf("Seedance 接口未开放 Seed 参数")
			}
			if (mode == "first" || mode == "frames") && p.FirstFrameAssetID == "" {
				return m, fmt.Errorf("请选择首帧")
			}
			if mode == "frames" && p.LastFrameAssetID == "" {
				return m, fmt.Errorf("请选择尾帧")
			}
			return m, nil
		}
	}
	return contract.VideoModeDTO{}, fmt.Errorf("不支持的 Seedance 模型或模式")
}

type submitRequest struct {
	Model                 string        `json:"model"`
	Prompt                string        `json:"prompt,omitempty"`
	Duration              int           `json:"duration"`
	Resolution            string        `json:"resolution"`
	Ratio                 string        `json:"ratio"`
	GenerateAudio         bool          `json:"generate_audio"`
	Watermark             bool          `json:"watermark"`
	OmniReferenceTaskType string        `json:"omni_reference_task_type,omitempty"`
	Content               []contentItem `json:"content,omitempty"`
	// Legacy fields remain populated for the old /api/v1 compatibility endpoint.
	Image  string   `json:"image,omitempty"`
	Tail   string   `json:"image_tail,omitempty"`
	Images []string `json:"images,omitempty"`
	Videos []string `json:"video,omitempty"`
	Audios []string `json:"audio,omitempty"`
}

type contentItem struct {
	Type     string    `json:"type"`
	Text     string    `json:"text,omitempty"`
	ImageURL *mediaURL `json:"image_url,omitempty"`
	VideoURL *mediaURL `json:"video_url,omitempty"`
	AudioURL *mediaURL `json:"audio_url,omitempty"`
	Role     string    `json:"role,omitempty"`
}
type mediaURL struct {
	URL string `json:"url"`
}

func prepare(model string, req contract.VideoRequestDTO) (submitRequest, error) {
	m, err := parameters(model, req.Params)
	if err != nil {
		return submitRequest{}, err
	}
	b := submitRequest{Model: model, Prompt: strings.TrimSpace(req.Prompt), Duration: req.Params.DurationSec, Resolution: req.Params.Resolution, Ratio: req.Params.AspectRatio, GenerateAudio: true}
	if model == "seedance-2.5-guanfang" && (req.Params.Mode == "omni" || req.Params.Mode == "") {
		b.OmniReferenceTaskType = "reference"
	}
	if b.Prompt == "" || utf8.RuneCountInString(b.Prompt) > m.PromptMax {
		return b, fmt.Errorf("请填写有效的视频提示词（最多 200000 字）")
	}
	if b.Duration == 0 {
		b.Duration = 5
	}
	if b.Resolution == "" {
		b.Resolution = "720p"
	}
	if b.Ratio == "" {
		b.Ratio = m.AspectRatios[0]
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
	if m.TotalMediaMax > 0 && len(images)+len(req.Videos)+len(req.Audios) > m.TotalMediaMax {
		return b, fmt.Errorf("C 线参考素材合计最多 12 个")
	}
	if len(req.Audios) > 0 && !strings.HasPrefix(model, "seedance-2.5") && len(images)+len(req.Videos) == 0 {
		return b, fmt.Errorf("Seedance 2.0 音频需要同时提供图片或视频")
	}
	urls := func(items []contract.MediaInputDTO) ([]string, error) {
		out := []string{}
		for _, v := range items {
			if _, err := netguard.PublicHTTPSURL(v.URL); err != nil {
				return nil, fmt.Errorf("参考素材需要有效的公网 HTTPS 临时链接")
			}
			out = append(out, v.URL)
		}
		return out, nil
	}
	im, err := urls(images)
	if err != nil {
		return b, err
	}
	b.Videos, err = urls(req.Videos)
	if err != nil {
		return b, err
	}
	b.Audios, err = urls(req.Audios)
	if err != nil {
		return b, err
	}
	if m.ID == "first" || m.ID == "frames" {
		b.Image = im[0]
		if len(im) > 1 {
			b.Tail = im[1]
		}
	} else {
		b.Images = im
	}
	// The public xuetianai Seedance endpoint accepts a typed content array.
	b.Content = append(b.Content, contentItem{Type: "text", Text: b.Prompt})
	for i, u := range im {
		role := "reference_image"
		if m.ID == "first" && i == 0 {
			role = "first_frame"
		}
		if m.ID == "frames" {
			if i == 0 {
				role = "first_frame"
			} else {
				role = "last_frame"
			}
		}
		b.Content = append(b.Content, contentItem{Type: "image_url", ImageURL: &mediaURL{URL: u}, Role: role})
	}
	for _, u := range b.Videos {
		b.Content = append(b.Content, contentItem{Type: "video_url", VideoURL: &mediaURL{URL: u}, Role: "reference_video"})
	}
	for _, u := range b.Audios {
		b.Content = append(b.Content, contentItem{Type: "audio_url", AudioURL: &mediaURL{URL: u}, Role: "reference_audio"})
	}
	return b, nil
}
