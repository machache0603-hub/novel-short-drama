package app

import (
	"context"
	"errors"
	"strings"

	"backend/internal/modules/workflow/domain"
)

// 完成后的保存只追加原节点历史，不接收客户端草稿，也不创建已经删除的节点。
func (s *service) publishIndependentNodeResult(ctx context.Context, workflowID string, run RunDTO, expectedSelection ...string) error {
	if _, err := workflowUser(ctx); err != nil {
		return err
	}
	if run.Status != "done" || run.VideoNodeID == "" {
		return nil
	}
	state, found := run.States[run.VideoNodeID]
	if !found || state.Status != "done" || state.GenerationID != run.ID+":"+run.VideoNodeID || state.OutputAssetID == "" {
		return domain.ErrRunNotFound
	}
	repo, ok := s.repo.(nodeSubmissionRepository)
	if !ok {
		return domain.ErrRunNotFound
	}
	unlock := s.lockWorkflow(ctx, workflowID)
	defer unlock()
	current, err := repo.LoadNodeDraft(ctx, workflowID, run.VideoNodeID)
	if err != nil {
		// 资产和独立运行记录已经保留；删除后的迟到结果不复活任务块。
		if errors.Is(err, domain.ErrNodeNotFound) || errors.Is(err, domain.ErrNotFound) {
			return nil
		}
		return err
	}
	if current.Node.Role != roleVideo || current.Node.MediaDisplayOnly {
		return nil
	}
	_, err = repo.AppendNodeResult(ctx, workflowID, run.VideoNodeID, domain.NodeResultDTO{ID: state.GenerationID, RunID: run.ID, CreatedAt: run.StartedAt, State: state}, expectedSelection...)
	return err
}

// NodeVideoResult 返回当前块已有历史及指定原运行结果，读取不修复或写入记录。
func (s *service) NodeVideoResult(ctx context.Context, workflowID, nodeID, runID string) (NodeDTO, error) {
	if _, err := workflowUser(ctx); err != nil {
		return NodeDTO{}, err
	}
	if runID == "" || strings.ContainsAny(runID, "/\\\x00") || len(runID) > 100 {
		return NodeDTO{}, domain.ErrRunNotFound
	}
	repo, ok := s.repo.(nodeSubmissionRepository)
	if !ok {
		return NodeDTO{}, domain.ErrNodeNotFound
	}
	current, err := repo.LoadNodeDraft(ctx, workflowID, nodeID)
	if err != nil {
		return NodeDTO{}, err
	}
	run, err := s.RunStatus(ctx, workflowID, runID)
	if err != nil || run.VideoNodeID != nodeID {
		return NodeDTO{}, domain.ErrRunNotFound
	}
	state, exists := run.States[nodeID]
	if !exists || run.Status != "done" || state.Status != "done" || state.OutputAssetID == "" {
		return NodeDTO{}, domain.ErrRunNotFound
	}
	node := current.Node
	if node.Role != roleVideo || node.MediaDisplayOnly {
		return NodeDTO{}, domain.ErrNodeNotFound
	}
	identity := state.GenerationID
	if identity == "" {
		identity = run.ID + ":" + nodeID
	}
	for _, result := range node.ResultHistory {
		if result.ID == identity {
			return node, nil
		}
	}
	node.ResultHistory = append(node.ResultHistory, domain.NodeResultDTO{ID: identity, RunID: run.ID, CreatedAt: run.StartedAt, State: state})
	return node, nil
}
