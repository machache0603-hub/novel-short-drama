package workflow

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/gif"
	"math/rand"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

// audioInput 一段随视频生成任务下发的参考音频。
type audioInput struct {
	name string
	mime string
	data []byte
}

// mediaOutput 媒体生成产物(视频/动图),由调用方写回资产库。
type mediaOutput struct {
	Name string
	Mime string
	Data []byte
}

// videoParams 视频生成参数,来自节点配置;厂商不支持的参数由 driver 忽略或报错。
type videoParams struct {
	DurationSec int    // 时长(秒);0 表示厂商默认
	AspectRatio string // 宽高比,如 16:9 / 9:16 / 1:1;空表示厂商默认
	Resolution  string // 分辨率档位,如 720p / 1080p;空表示厂商默认
}

// videoRequest 一次视频生成请求:提示词 + 参考图 + 参考音频 + 生成参数。
type videoRequest struct {
	Prompt string
	Images []imageInput
	Audios []audioInput
	Params videoParams
}

// videoGenerator 视频生成执行器抽象。真实厂商 API 普遍为异步任务制
// (提交任务 → 轮询状态 → 下载结果),driver 内部自行封装提交与轮询,
// 对外保持同步语义并尊重 ctx 取消;runner 不感知异步细节。
type videoGenerator interface {
	Name() string
	GenerateVideo(ctx context.Context, req videoRequest) (mediaOutput, int, error)
}

/* ---------- 协议驱动注册表:接入新厂商只需登记一个工厂 ---------- */

// videoDriverFactory 按服务商配置创建执行器;base/key/model 来自平台或用户自配置。
type videoDriverFactory func(base, key, model string) videoGenerator

// 已支持的视频协议;接入新厂商(可灵、即梦、通义万相等)时新增常量并在
// videoDrivers 中登记对应工厂,其余代码(配置、注册表、runner、前端)无需改动。
const videoProtocolMock = "mock"

var videoDrivers = map[string]videoDriverFactory{
	videoProtocolMock: func(_, _, model string) videoGenerator { return mockVideoProvider{model: model} },
}

// videoProtocols 全部已登记协议,按字典序返回(供前端下拉与参数校验)。
func videoProtocols() []string {
	out := make([]string, 0, len(videoDrivers))
	for p := range videoDrivers {
		out = append(out, p)
	}
	sort.Strings(out)
	return out
}

// newVideoGenerator 按协议创建执行器;协议未登记或(mock 之外)缺 Key 时回落内置模拟。
func newVideoGenerator(protocol, base, key, model string) videoGenerator {
	p := strings.ToLower(strings.TrimSpace(protocol))
	f, ok := videoDrivers[p]
	if !ok || (p != videoProtocolMock && key == "") {
		return mockVideoProvider{model: model}
	}
	return f(base, key, model)
}

/* ---------- 内置模拟:生成一段占位动图 ---------- */

type mockVideoProvider struct {
	model string // 展示用的模型 id,可为空
}

func (p mockVideoProvider) Name() string {
	if p.model != "" {
		return "内置模拟(视频 · " + p.model + ")"
	}
	return "内置模拟(视频)"
}

// GenerateVideo 模拟 2~4 秒的生成耗时后,产出一段与提示词相关的渐变占位动图(GIF)。
// 参考图与参考音频只统计数量,生成参数仅回显,便于验证链路;接入真实厂商后由其消费。
func (p mockVideoProvider) GenerateVideo(ctx context.Context, req videoRequest) (mediaOutput, int, error) {
	d := time.Duration(2000+rand.Intn(2000)) * time.Millisecond
	select {
	case <-ctx.Done():
		return mediaOutput{}, 0, ctx.Err()
	case <-time.After(d):
	}
	data, err := renderPlaceholderGIF(req.Prompt)
	if err != nil {
		return mediaOutput{}, 0, fmt.Errorf("render mock video: %w", err)
	}
	return mediaOutput{Name: "模拟视频.gif", Mime: "image/gif", Data: data},
		utf8.RuneCountInString(req.Prompt)/3 + 200, nil
}

// videoParamsText 参数的可读摘要,用于运行日志;全部为默认值时返回空串。
func videoParamsText(p videoParams) string {
	var parts []string
	if p.DurationSec > 0 {
		parts = append(parts, fmt.Sprintf("时长 %ds", p.DurationSec))
	}
	if p.AspectRatio != "" {
		parts = append(parts, "宽高比 "+p.AspectRatio)
	}
	if p.Resolution != "" {
		parts = append(parts, "分辨率 "+p.Resolution)
	}
	return strings.Join(parts, " · ")
}

// renderPlaceholderGIF 生成 12 帧的流动渐变动图;色相由提示词内容决定,
// 同一提示词产出稳定、不同提示词肉眼可辨。
func renderPlaceholderGIF(prompt string) ([]byte, error) {
	const w, h, frames = 320, 180, 12
	seed := 0
	for _, r := range prompt {
		seed = (seed*31 + int(r)) & 0xffff
	}
	pal := make(color.Palette, 0, 64)
	for i := 0; i < 64; i++ {
		t := float64(i) / 63
		pal = append(pal, color.RGBA{
			R: uint8(30 + 180*t*float64((seed%3)+1)/3),
			G: uint8(40 + 160*(1-t)*float64((seed/3%3)+1)/3),
			B: uint8(60 + 170*t),
			A: 255,
		})
	}
	out := &gif.GIF{}
	for f := 0; f < frames; f++ {
		img := image.NewPaletted(image.Rect(0, 0, w, h), pal)
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				v := (x + y + f*(w/frames) + seed) % (w / 2)
				img.SetColorIndex(x, y, uint8(v*63/(w/2)))
			}
		}
		out.Image = append(out.Image, img)
		out.Delay = append(out.Delay, 12) // 单位 10ms,约 8fps
	}
	var buf bytes.Buffer
	if err := gif.EncodeAll(&buf, out); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// mediaFileExt 按 mime 决定产物文件扩展名。
func mediaFileExt(mime string) string {
	switch {
	case strings.Contains(mime, "gif"):
		return ".gif"
	case strings.HasPrefix(mime, "video/webm"):
		return ".webm"
	default:
		return ".mp4"
	}
}
