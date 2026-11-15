package app

import (
	"context"
	"errors"
	"os"
	"time"

	"backend/internal/modules/workflow/domain"
)

// nodeImageRepository 由节点增量仓库实现；图片热路径只经过这些单节点读取和写入。
type nodeImageRepository interface {
	LoadNodeDraft(context.Context, string, string) (domain.NodeTaskContext, error)
	LoadNodeImageContext(context.Context, string, string) (domain.NodeTaskContext, error)
	CommitNodeImageDrafts(context.Context, string, []domain.NodeDraftPatch, []EdgeDTO, string) (domain.NodeTaskContext, error)
	LoadNodeImageStates(context.Context, string, []string) ([]domain.NodeImageStateDTO, error)
	LoadNodeImageResult(context.Context, string, string, string) (domain.NodeImageResultDTO, error)
	UpdateNodeServerState(context.Context, string, string, func(*NodeDTO) (bool, error)) (NodeDTO, error)
	LoadNodeImageSubmission(context.Context, string, string) (domain.NodeSubmissionRecord, error)
	StoreNodeImageSubmission(context.Context, string, domain.NodeSubmissionRecord) error
	PendingNodeImageSubmission(context.Context, string, string) (domain.NodeSubmissionRecord, error)
}

const imageInterruptedMessage = "服务重启后生成已中断，请核对服务商任务记录后重试"

// updateImageNodeLocked 要求调用方已持有工作流锁，与整图保存串行；只在节点锁内读取当前节点、
// 修改服务端字段并提交一次增量，不读旧整图再覆盖回来。
func (s *service) updateImageNodeLocked(ctx context.Context, workflowID, nodeID string, mutate func(*NodeDTO) (bool, error)) (NodeDTO, error) {
	if repo, ok := s.repo.(nodeImageRepository); ok {
		var node NodeDTO
		var err error
		for attempt := 0; attempt < 3; attempt++ {
			node, err = repo.UpdateNodeServerState(ctx, workflowID, nodeID, mutate)
			if !errors.Is(err, domain.ErrNodeConflict) {
				break
			}
		}
		return node, err
	}
	// 仅兼容未实现节点存储的手写测试仓库；生产 FS/PG 均走上面的增量路径。
	f, err := s.loadDefinition(ctx, workflowID)
	if err != nil {
		return NodeDTO{}, err
	}
	for i := range f.Workflow.Nodes {
		if f.Workflow.Nodes[i].ID != nodeID {
			continue
		}
		changed, err := mutate(&f.Workflow.Nodes[i])
		if err != nil || !changed {
			return f.Workflow.Nodes[i], err
		}
		f.Workflow.UpdatedAt = nowStr()
		return f.Workflow.Nodes[i], s.storeDefinition(ctx, f)
	}
	return NodeDTO{}, ErrNodeNotFound
}

func (s *service) updateImageNode(ctx context.Context, workflowID, nodeID string, mutate func(*NodeDTO) (bool, error)) (NodeDTO, error) {
	unlock := s.lockWorkflow(ctx, workflowID)
	defer unlock()
	return s.updateImageNodeLocked(ctx, workflowID, nodeID, mutate)
}

// updateImageJob 只修改仍绑定原 img_ 任务的图片块；删除、改类型或已替换任务时不写入。
func (s *service) updateImageJob(ctx context.Context, workflowID, nodeID, jobID string, mutate func(*NodeDTO) bool) (bool, error) {
	matched := false
	_, err := s.updateImageNode(ctx, workflowID, nodeID, func(n *NodeDTO) (bool, error) {
		matched = n.Role == roleImage && n.ImageGeneration != nil && n.ImageGeneration.ID == jobID
		if !matched {
			return false, nil
		}
		return mutate(n), nil
	})
	if errors.Is(err, ErrNodeNotFound) || errors.Is(err, ErrNotFound) {
		return false, nil
	}
	return matched, err
}

// loadImageNode 只读取单个节点；节点仓库不复制整张画布。
func (s *service) loadImageNode(ctx context.Context, workflowID, nodeID string) (NodeDTO, error) {
	if repo, ok := s.repo.(nodeImageRepository); ok {
		draft, err := repo.LoadNodeDraft(ctx, workflowID, nodeID)
		return draft.Node, err
	}
	f, err := s.loadDefinition(ctx, workflowID)
	if err != nil {
		return NodeDTO{}, err
	}
	for _, n := range f.Workflow.Nodes {
		if n.ID == nodeID {
			return n, nil
		}
	}
	return NodeDTO{}, ErrNodeNotFound
}

// imageJobOrphaned 只根据持久证据判断：启动恢复已完成、无本进程 worker，且原任务既无
// 上游提交检查点也无成品取回记录。仅“进程内没有 worker”不足以判定中断。
func (s *service) imageJobOrphaned(ctx context.Context, owner int64, workflowID, nodeID string, g *ImageGenerationDTO) bool {
	if g == nil || g.Status != "running" || g.Paused || imageDeliveryPhase(g.Phase) || !s.imageRecoveryReady.Load() {
		return false
	}
	if value, ok := s.imageJobs.Load(imageJobKey{userID: owner, workflowID: workflowID, nodeID: nodeID}); ok && value == g.ID {
		return false
	}
	if raw, ok := s.imageControls.Load(g.ID); ok {
		control := raw.(*imageJobControl)
		control.mu.Lock()
		busy := len(control.workers) > 0
		control.mu.Unlock()
		if busy {
			return false
		}
	}
	readCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if s.imageSubmissions != nil {
		if _, err := s.imageSubmissions.Get(readCtx, g.ID); err == nil || !errors.Is(err, os.ErrNotExist) {
			return false
		}
	}
	if s.imageDeliveries != nil {
		if _, err := s.imageDeliveries.Get(readCtx, g.ID); err == nil || !errors.Is(err, os.ErrNotExist) {
			return false
		}
	}
	return true
}

// projectImageGeneration 是纯读取投影：附加本站队号，并把有证据的中断任务显示为失败；
// 不写入、不退款、不重提。持久清理只在显式提交时进行。
func (s *service) projectImageGeneration(ctx context.Context, owner int64, workflowID, nodeID string, g *ImageGenerationDTO) *ImageGenerationDTO {
	if g == nil {
		return nil
	}
	state := *g
	state.Queue = nil
	if state.Status == "running" && !state.Paused {
		if value, ok := s.imageQueue.Load(state.ID); ok {
			q := value.(domain.QueueStatusDTO)
			state.Queue = &q
		}
	}
	if s.imageJobOrphaned(ctx, owner, workflowID, nodeID, g) {
		state = ImageGenerationDTO{ID: g.ID, Model: g.Model, Status: "failed", Phase: "failed", Usage: g.Usage, Progress: g.Progress, ProgressKind: g.ProgressKind, Error: imageInterruptedMessage}
	}
	return &state
}

func (s *service) projectImageNode(ctx context.Context, owner int64, workflowID string, node NodeDTO) NodeDTO {
	if node.Role == roleImage && node.ImageGeneration != nil {
		node.ImageGeneration = s.projectImageGeneration(ctx, owner, workflowID, node.ID, node.ImageGeneration)
	}
	return node
}

// finalizeOrphanImageLocked 在调用方持有工作流锁的显式写操作中，把有证据的中断任务落盘为失败，
// 并按原规则释放其费用占用。账务接口幂等，重启时钱包已退款的记录不会重复退款。
func (s *service) finalizeOrphanImageLocked(ctx context.Context, owner int64, workflowID, nodeID string) error {
	node, err := s.loadImageNode(ctx, workflowID, nodeID)
	if err != nil || node.Role != roleImage || !s.imageJobOrphaned(ctx, owner, workflowID, nodeID, node.ImageGeneration) {
		if errors.Is(err, ErrNodeNotFound) {
			return nil
		}
		return err
	}
	old := *node.ImageGeneration
	usage := s.finishGenerationBilling(ctx, owner, old.ID, old.Usage, true)
	_, err = s.updateImageNodeLocked(ctx, workflowID, nodeID, func(n *NodeDTO) (bool, error) {
		g := n.ImageGeneration
		if n.Role != roleImage || g == nil || g.ID != old.ID || g.Status != "running" || g.Paused {
			return false, nil
		}
		n.ImageGeneration = &ImageGenerationDTO{ID: g.ID, Model: g.Model, Status: "failed", Phase: "failed", Usage: usage, Progress: g.Progress, ProgressKind: g.ProgressKind, Error: imageInterruptedMessage}
		return true, nil
	})
	return err
}
