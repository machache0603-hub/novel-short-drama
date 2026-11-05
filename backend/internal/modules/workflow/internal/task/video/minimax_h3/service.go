package minimaxh3

import (
	"context"
	"fmt"
	"strings"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/netguard"
)

// repository 由消费方定义，HTTP 协议与视频下载在 client.go 实现。
type repository interface {
	Submit(ctx context.Context, workflow string, req submitRequest) (taskResult, error)
	Poll(ctx context.Context, taskID string) (taskResult, error)
	Download(ctx context.Context, result taskResult) (contract.VideoMediaDTO, error)
}

type Service interface {
	Name() string
	GenerateVideo(ctx context.Context, req contract.VideoRequestDTO) (contract.VideoMediaDTO, int, error)
}

type service struct {
	repo                  repository
	workflow              string
	configErr             error
	pollInterval, timeout time.Duration
}

func New(base, key, workflow string, resolvers ...netguard.Resolver) Service {
	base, key, workflow = strings.TrimRight(strings.TrimSpace(base), "/"), strings.TrimSpace(key), strings.TrimSpace(workflow)
	s := &service{workflow: workflow, pollInterval: 3 * time.Second, timeout: 30 * time.Minute}
	u, err := netguard.PublicHTTPSURL(base)
	switch {
	case err != nil:
		s.configErr = fmt.Errorf("MiniMax H3 接口地址无效: %w", err)
	case u.RawQuery != "" || (u.Path != "" && u.Path != "/api/v1"):
		s.configErr = fmt.Errorf("MiniMax H3 接口地址请填写站点根地址或 /api/v1，不要包含工作流路径或查询参数")
	case key == "" || strings.ContainsAny(key, "\r\n"):
		s.configErr = fmt.Errorf("MiniMax H3 需要 AutoDL ComfyUI 分组的 Token，请在视频模型设置中填写")
	case !supportedWorkflow(workflow):
		s.configErr = fmt.Errorf("当前 MiniMax H3 驱动支持文生视频、全模态、多图参考和首尾帧对应的工作流，请选择已适配版本")
	default:
		s.repo = newClient(strings.TrimSuffix(base, "/api/v1"), key, resolvers...)
	}
	return s
}

func (s *service) Name() string { return "AutoDL · MiniMax H3" }

// ValidateConfig 只做本地配置检查，不提交任务、不消费额度。
func (s *service) ValidateConfig(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return s.configErr
}

func (s *service) GenerateVideo(ctx context.Context, req contract.VideoRequestDTO) (contract.VideoMediaDTO, int, error) {
	if err := ctx.Err(); err != nil {
		return contract.VideoMediaDTO{}, 0, err
	}
	if s.configErr != nil {
		return contract.VideoMediaDTO{}, 0, s.configErr
	}
	body, err := prepareRequest(req, s.workflow)
	if err != nil {
		return contract.VideoMediaDTO{}, 0, fmt.Errorf("MiniMax H3 参数校验: %w", err)
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	// 提交只做一次，网络超时也不自动重试，避免重复计费。
	mode, _ := modeFor(s.workflow, req.Params.Mode)
	contract.ReportVideoStage(ctx, "submitting")
	result, err := s.repo.Submit(ctx, mode.Workflow, body)
	if err != nil {
		return contract.VideoMediaDTO{}, 0, fmt.Errorf("MiniMax H3 提交失败（未自动重试，请先查 AutoDL 调用日志）: %w", err)
	}
	if !validID(result.TaskID) {
		return contract.VideoMediaDTO{}, 0, fmt.Errorf("MiniMax H3 提交未返回有效 task_id，请先查 AutoDL 调用日志再重试")
	}
	id := result.TaskID
	for {
		if err := ctx.Err(); err != nil {
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("MiniMax H3 任务 %s 本地等待结束，远端任务可能仍在执行: %w", id, err)
		}
		switch strings.ToUpper(result.Status) {
		case "SUCCESS", "COMPLETED": // API 文档与工作流输出示例分别使用这两个成功状态。
			contract.ReportVideoStage(ctx, "downloading")
			media, err := s.repo.Download(ctx, result)
			if err != nil {
				return contract.VideoMediaDTO{}, 0, fmt.Errorf("MiniMax H3 任务 %s 已生成但下载失败，请尽快从 AutoDL 保存产物: %w", id, err)
			}
			return media, 0, nil // 按视频计费，不能虚构文本 token 数。
		case "FAILED", "CANCELED", "CANCELLED":
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("MiniMax H3 任务 %s 失败或已取消，请查看 AutoDL 调用日志", id)
		case "QUEUED":
			contract.ReportVideoStatus(ctx, "queued")
		case "RUNNING":
			contract.ReportVideoStatus(ctx, "running")
		default:
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("MiniMax H3 任务 %s 返回未识别状态，请查看 AutoDL 调用日志", id)
		}
		timer := time.NewTimer(s.pollInterval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("MiniMax H3 任务 %s 本地停止等待，远端任务可能仍在执行: %w", id, ctx.Err())
		case <-timer.C:
		}
		result, err = s.repo.Poll(ctx, id)
		if err != nil {
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("MiniMax H3 任务 %s 查询失败，远端任务可能仍在执行: %w", id, err)
		}
		if result.TaskID != "" && result.TaskID != id {
			return contract.VideoMediaDTO{}, 0, fmt.Errorf("MiniMax H3 查询返回的 task_id 不匹配")
		}
	}
}

func validID(value string) bool {
	if len(value) == 0 || len(value) > 128 {
		return false
	}
	for _, r := range value {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_') {
			return false
		}
	}
	return true
}
