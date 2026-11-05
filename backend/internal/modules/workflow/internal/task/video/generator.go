package video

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

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/internal/task/video/minimax_h3"
	"backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	"backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
	"backend/internal/pkg/netguard"
)

// MediaDTO 媒体生成产物(视频/动图),由调用方写回资产库。
type MediaDTO = contract.VideoMediaDTO

// ParamsDTO 视频生成参数,来自节点配置;厂商不支持的参数由 driver 忽略或报错。
type ParamsDTO = contract.VideoParamsDTO

// RequestDTO 一次视频生成请求:提示词 + 参考图 + 参考音频 + 生成参数。
type RequestDTO = contract.VideoRequestDTO

// Generator 视频生成执行器抽象。真实厂商 API 普遍为异步任务制
// (提交任务 → 轮询状态 → 下载结果),driver 内部自行封装提交与轮询,
// 对外保持同步语义并尊重 ctx 取消;runner 不感知异步细节。
type Generator interface {
	Name() string
	GenerateVideo(ctx context.Context, req RequestDTO) (MediaDTO, int, error)
}

/* ---------- 协议驱动注册表:接入新厂商只需登记一个工厂 ---------- */

// videoDriverFactory 按服务商配置创建执行器;base/key/model 来自平台或用户自配置。
type videoDriverFactory func(base, key, model string, resolvers ...netguard.Resolver) Generator

// 已支持的视频协议;接入新厂商(可灵、即梦、通义万相等)时新增常量并在
// videoDrivers 中登记对应工厂,其余代码(配置、注册表、runner、前端)无需改动。
const ProtocolMock = "mock"
const ProtocolMiniMaxH3 = minimaxh3.Protocol
const ProtocolUnifiedVideoTasks = videotasks.Protocol

func videoDrivers() map[string]videoDriverFactory {
	return map[string]videoDriverFactory{
		miaowu.Protocol: func(base, key, model string, resolvers ...netguard.Resolver) Generator {
			return miaowu.New(base, key, model, resolvers...)
		},
		yihong.Protocol: func(base, key, model string, resolvers ...netguard.Resolver) Generator {
			return yihong.New(base, key, model, resolvers...)
		},
		seedance.Protocol: func(base, key, model string, resolvers ...netguard.Resolver) Generator {
			return seedance.New(base, key, model, resolvers...)
		},
		ProtocolUnifiedVideoTasks: func(base, key, model string, resolvers ...netguard.Resolver) Generator {
			return videotasks.New(base, key, model, resolvers...)
		},
		ProtocolMock: func(_, _, model string, _ ...netguard.Resolver) Generator { return mockVideoProvider{model: model} },
		ProtocolMiniMaxH3: func(base, key, model string, resolvers ...netguard.Resolver) Generator {
			return minimaxh3.New(base, key, model, resolvers...)
		},
	}
}

// Protocols 全部已登记协议,按字典序返回(供前端下拉与参数校验)。
func Protocols() []string {
	out := make([]string, 0, len(videoDrivers()))
	for p := range videoDrivers() {
		// The unified task API is a managed platform protocol. It is exposed
		// by the admin provider API, but is intentionally excluded from the
		// legacy custom-protocol selector returned by this registry.
		if p == ProtocolUnifiedVideoTasks || p == yihong.Protocol || p == miaowu.Protocol {
			continue
		}
		out = append(out, p)
	}
	sort.Strings(out)
	return out
}

// NewGenerator 按协议创建执行器；真实驱动缺少 Key 时明确报错，不能冒充生成成功。
func NewGenerator(protocol, base, key, model string, resolvers ...netguard.Resolver) Generator {
	p := strings.ToLower(strings.TrimSpace(protocol))
	f, ok := videoDrivers()[p]
	if !ok {
		return unavailableVideoProvider{}
	}
	return f(base, key, model, resolvers...)
}

type unavailableVideoProvider struct{}

func (unavailableVideoProvider) Name() string { return "未支持的视频协议" }
func (unavailableVideoProvider) ValidateConfig(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return fmt.Errorf("视频协议未登记，请在模型设置中重新选择协议")
}
func (unavailableVideoProvider) GenerateVideo(ctx context.Context, _ RequestDTO) (MediaDTO, int, error) {
	return MediaDTO{}, 0, (unavailableVideoProvider{}).ValidateConfig(ctx)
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
func (p mockVideoProvider) GenerateVideo(ctx context.Context, req RequestDTO) (MediaDTO, int, error) {
	d := time.Duration(2000+rand.Intn(2000)) * time.Millisecond
	select {
	case <-ctx.Done():
		return MediaDTO{}, 0, ctx.Err()
	case <-time.After(d):
	}
	data, err := renderPlaceholderGIF(req.Prompt)
	if err != nil {
		return MediaDTO{}, 0, fmt.Errorf("render mock video: %w", err)
	}
	return MediaDTO{Name: "模拟视频.gif", Mime: "image/gif", Data: data},
		utf8.RuneCountInString(req.Prompt)/3 + 200, nil
}

// videoParamsText 参数的可读摘要,用于运行日志;全部为默认值时返回空串。
func videoParamsText(p ParamsDTO) string {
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
