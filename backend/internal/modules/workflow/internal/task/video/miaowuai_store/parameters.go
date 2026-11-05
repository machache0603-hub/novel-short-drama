// Package miaowu 实现喵呜 API 的 Seedance 视频兼容接口。
package miaowu

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
)

const Protocol = "miaowu-seedance"

// Models 按 2026-10-13 模型广场的精确标识返回独立副本。
func Models() []string {
	return []string{"dola-seedance-2.0-fast", "dola-seedance-2.5", "jimeng-seedance-2.5", "seedance-2.0", "seedance-2.0-fast", "seedance-2.0-mini", "seedance-2.5", "seedance-2.5-deal", "seedance-2.5-pro"}
}

func Modes(model string) []contract.VideoModeDTO {
	if !slices.Contains(Models(), model) {
		return nil
	}
	m := contract.VideoModeDTO{ID: "text", Name: "文生视频", Workflow: model, DurationMin: 4, DurationMax: 15, DurationDefault: 5,
		Resolutions: []string{"720p"}, AspectRatios: []string{"1:1", "16:9", "9:16", "4:3", "3:4", "21:9"}}
	images, audios, videos := 9, 3, 0
	switch model {
	case "dola-seedance-2.5":
		m.DurationMax, images, audios = 30, 30, 10
	case "jimeng-seedance-2.5":
		m.DurationMax, images, audios = 30, 30, 10
		m.Resolutions = []string{"720p", "480p"}
		m.AspectRatios = []string{"16:9", "9:16", "4:3", "3:4", "21:9", "1:1"}
	case "seedance-2.0":
		m.Resolutions, videos = []string{"720p", "1080p"}, 3
	case "seedance-2.0-fast", "seedance-2.0-mini":
		m.Resolutions, m.AspectRatios = []string{"480p", "720p"}, m.AspectRatios[:5]
	case "seedance-2.5":
		m.DurationMax, images, audios = 30, 30, 10
		m.Resolutions, m.AspectRatios = []string{"480p", "720p"}, m.AspectRatios[:5]
	case "seedance-2.5-deal":
		m.DurationMax, images, audios = 29, 30, 10
		m.AspectRatios = []string{"16:9", "9:16", "4:3", "3:4", "1:1"}
	case "seedance-2.5-pro":
		m.DurationMin, m.DurationMax, images, audios, videos = 5, 30, 30, 10, 10
		m.AspectRatios = []string{"16:9", "9:16"}
	}
	omni := m
	omni.ID, omni.Name, omni.ImageMax, omni.AudioMax, omni.VideoMax = "omni", "参考素材", images, audios, videos
	return []contract.VideoModeDTO{m, omni}
}

func (s *service) modelModes() []contract.VideoModeDTO {
	if s.catalog != nil {
		return contract.CloneCatalogVideoModel(*s.catalog).Modes
	}
	if s.catalogRequired {
		return nil
	}
	return Modes(s.model)
}
func (s *service) Modes() ([]contract.VideoModeDTO, string) {
	if s.catalogRequired && s.configErr != nil {
		return nil, ""
	}
	return s.modelModes(), "text"
}
func (s *service) ValidateParams(ctx context.Context, p contract.VideoParamsDTO) error {
	if err := s.ValidateConfig(ctx); err != nil {
		return err
	}
	_, err := parametersWithModes(s.model, s.modelModes(), p)
	return err
}
func parameters(model string, p contract.VideoParamsDTO) (contract.VideoModeDTO, error) {
	return parametersWithModes(model, Modes(model), p)
}
func parametersWithModes(model string, modes []contract.VideoModeDTO, p contract.VideoParamsDTO) (contract.VideoModeDTO, error) {
	mode := p.Mode
	if mode == "" {
		mode = "text"
	}
	for _, m := range modes {
		if mode != m.ID {
			continue
		}
		if p.DurationSec != 0 && len(m.DurationOptions) > 0 && !slices.Contains(m.DurationOptions, p.DurationSec) {
			return m, fmt.Errorf("%s 时长只能选择 %v 秒", model, m.DurationOptions)
		}
		if p.DurationSec != 0 && (p.DurationSec < m.DurationMin || p.DurationSec > m.DurationMax) {
			return m, fmt.Errorf("%s 时长须为 %d～%d 秒的整数", model, m.DurationMin, m.DurationMax)
		}
		if p.Resolution != "" && !slices.Contains(m.Resolutions, p.Resolution) {
			return m, fmt.Errorf("%s 仅支持 %s", model, strings.Join(m.Resolutions, "/"))
		}
		if p.AspectRatio != "" && !slices.Contains(m.AspectRatios, p.AspectRatio) {
			return m, fmt.Errorf("%s 不支持所选画幅", model)
		}
		if p.Seed != nil || p.GenerateAudio != nil || p.CameraMovement != "" || p.FirstFrameAssetID != "" || p.LastFrameAssetID != "" {
			return m, fmt.Errorf("喵呜兼容接口不支持 Seed、声音开关、运镜或指定首尾帧，请清除这些参数")
		}
		return m, nil
	}
	return contract.VideoModeDTO{}, fmt.Errorf("不支持的喵呜 Seedance 模型或生成模式")
}

// 只声明官方兼容端点允许的字段，不向上游发送本地模式或未公开参数。
type submitRequest struct {
	Model      string   `json:"model"`
	Prompt     string   `json:"prompt"`
	Seconds    int      `json:"seconds"`
	Ratio      string   `json:"ratio"`
	Resolution string   `json:"resolution"`
	Images     []string `json:"image_urls,omitempty"`
	Videos     []string `json:"video_urls,omitempty"`
	Audios     []string `json:"audio_urls,omitempty"`
}

func prepare(model string, req contract.VideoRequestDTO) (submitRequest, error) {
	return prepareWithModes(model, Modes(model), req)
}
func prepareWithModes(model string, modes []contract.VideoModeDTO, req contract.VideoRequestDTO) (submitRequest, error) {
	m, err := parametersWithModes(model, modes, req.Params)
	if err != nil {
		return submitRequest{}, err
	}
	b := submitRequest{Model: model, Prompt: strings.TrimSpace(req.Prompt), Seconds: req.Params.DurationSec, Ratio: req.Params.AspectRatio, Resolution: req.Params.Resolution}
	if b.Prompt == "" {
		return b, fmt.Errorf("请填写视频提示词")
	}
	if m.PromptMax > 0 && utf8.RuneCountInString(b.Prompt) > m.PromptMax {
		return b, fmt.Errorf("%s 提示词最多 %d 字", model, m.PromptMax)
	}
	if b.Seconds == 0 {
		b.Seconds = m.DurationDefault
	}
	if b.Ratio == "" {
		b.Ratio = m.AspectRatios[0]
	}
	if b.Resolution == "" {
		b.Resolution = m.Resolutions[0]
	}
	if len(req.Images) > m.ImageMax || len(req.Videos) > m.VideoMax || len(req.Audios) > m.AudioMax {
		return b, fmt.Errorf("当前模式最多 %d 张图、%d 段视频、%d 段音频", m.ImageMax, m.VideoMax, m.AudioMax)
	}
	for _, group := range []struct {
		items  []contract.MediaInputDTO
		target *[]string
	}{{req.Images, &b.Images}, {req.Videos, &b.Videos}, {req.Audios, &b.Audios}} {
		for _, item := range group.items {
			if len(item.Data) > 0 {
				return b, fmt.Errorf("喵呜参考素材须使用公网链接，请配置本项目的素材公网地址")
			}
			if _, err := netguard.PublicHTTPSURL(item.URL); err != nil {
				return b, fmt.Errorf("参考素材需要有效的公网 HTTPS 链接")
			}
			*group.target = append(*group.target, item.URL)
		}
	}
	return b, nil
}
