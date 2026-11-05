package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video"
	"backend/internal/pkg/netguard"
	"context"
	"fmt"
	"slices"
	"strings"
)

// 注册表兼容层仅适配内部类型，视频生成实现位于 internal/task/video。
type videoGenerator = video.Generator
type videoRequest = video.RequestDTO
type videoParams = video.ParamsDTO
type mediaOutput = video.MediaDTO

const videoProtocolMock = video.ProtocolMock

type audioInput struct {
	name, mime string
	data       []byte
}

func newVideoGenerator(protocol, base, key, model string, resolvers ...netguard.Resolver) videoGenerator {
	return video.NewGenerator(protocol, base, key, model, resolvers...)
}

// 模拟驱动仅供内部测试，不能作为用户可配置或运行的协议。
func videoProtocols() []string {
	return slices.DeleteFunc(video.Protocols(), func(p string) bool {
		return isMockVideoProtocol(p) || p == "seedance-video-tasks" || p == video.ProtocolUnifiedVideoTasks
	})
}

func isMockVideoProtocol(protocol string) bool {
	return strings.EqualFold(strings.TrimSpace(protocol), videoProtocolMock)
}

// 失效或其他用户的引用不能回落到付费平台模型，避免意外消费。
type unavailableVideoGenerator struct{ err error }

func (unavailableVideoGenerator) Name() string { return "不可用的视频模型" }
func (g unavailableVideoGenerator) ValidateConfig(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if g.err != nil {
		return g.err
	}
	return ErrVideoModelNotFound
}
func (g unavailableVideoGenerator) GenerateVideo(ctx context.Context, _ videoRequest) (mediaOutput, int, error) {
	return mediaOutput{}, 0, g.ValidateConfig(ctx)
}

func videoConfigError(ctx context.Context, generator videoGenerator) error {
	if checker, ok := generator.(interface{ ValidateConfig(context.Context) error }); ok {
		return checker.ValidateConfig(ctx)
	}
	return ctx.Err()
}

// 只检查本次实际执行的节点；不能因未配置视频而先消耗上游文本模型额度。
func (s *service) validateVideoRun(ctx context.Context, nodes []NodeDTO, retained map[string]NodeRunDTO) error {
	for _, node := range nodes {
		if node.Role != roleVideo || node.MediaDisplayOnly {
			continue
		}
		if _, ok := retained[node.ID]; ok {
			continue
		}
		ctx := nodeAdmissionContext(ctx, node.ID)
		if node.Model == "" {
			return ErrVideoModelRequired
		}
		if err := videoConfigError(ctx, s.videoProviderFor(ctx, node.Model)); err != nil {
			return invalidVideoConfiguration(fmt.Errorf("视频任务「%s」: %w", node.Title, err))
		}
		if checker, ok := s.videoProviderFor(ctx, node.Model).(interface {
			ValidateParams(context.Context, contract.VideoParamsDTO) error
		}); ok {
			if err := checker.ValidateParams(ctx, taskRequest(node, "").Video); err != nil {
				return invalidVideoConfiguration(fmt.Errorf("视频任务「%s」: %w", node.Title, err))
			}
		}
	}
	return nil
}
