package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func closedMissingNodeVideoSubmission(record domain.NodeSubmissionRecord) bool {
	return record.Kind == "" && record.Phase == "failed" && !record.DispatchIntent && record.ErrorCode == domain.NodeVideoSubmissionClosedMissingCode
}

// ResolveNodeVideoSubmission 只封存确实缺失的本站编号，与提交使用相同的工作流锁。
// 一旦落盘，迟到的原 POST 只能读到 failed，不得再建立生成任务。
func (s *service) ResolveNodeVideoSubmission(ctx context.Context, workflowID, nodeID, submissionID string) (domain.NodeVideoSubmissionResolutionDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return domain.NodeVideoSubmissionResolutionDTO{}, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return domain.NodeVideoSubmissionResolutionDTO{}, ErrUnauthorized
	}
	if !nodeSubmissionID.MatchString(submissionID) {
		return domain.NodeVideoSubmissionResolutionDTO{}, domain.ErrInvalidNodeSubmission
	}
	repo, ok := s.repo.(nodeSubmissionRepository)
	if !ok {
		return domain.NodeVideoSubmissionResolutionDTO{}, domain.ErrInvalidNodeSubmission
	}
	unlock := s.lockWorkflow(ctx, workflowID)
	defer unlock()
	if record, err := repo.LoadNodeSubmission(ctx, workflowID, submissionID); err == nil {
		if record.NodeID != nodeID || record.Kind != "" {
			return domain.NodeVideoSubmissionResolutionDTO{}, domain.ErrNodeSubmissionNotFound
		}
		return domain.NodeVideoSubmissionResolutionDTO{Closed: closedMissingNodeVideoSubmission(record), Submission: s.nodeSubmissionProjection(ctx, repo, workflowID, record)}, nil
	} else if !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
		return domain.NodeVideoSubmissionResolutionDTO{}, err
	}
	// 只读取目标草稿及本节点占用；无关节点、入边或参考素材不参与封存判断。
	input, err := repo.LoadNodeDraft(ctx, workflowID, nodeID)
	if err != nil {
		return domain.NodeVideoSubmissionResolutionDTO{}, err
	}
	if input.OwnerID != u.ID || input.Node.ID != nodeID {
		return domain.NodeVideoSubmissionResolutionDTO{}, domain.ErrNodeSubmissionNotFound
	}
	if input.Node.Role != roleVideo || input.Node.MediaDisplayOnly {
		return domain.NodeVideoSubmissionResolutionDTO{}, domain.ErrInvalidNodeSubmission
	}
	if err := independentScopeAllowed(input); err != nil {
		return domain.NodeVideoSubmissionResolutionDTO{}, err
	}
	if _, active := s.nodeSubmissionActive.Load(nodeSubmissionKey(u.ID, workflowID, nodeID)); active || s.imageJobRunning(u.ID, workflowID, nodeID) {
		return domain.NodeVideoSubmissionResolutionDTO{}, domain.ErrNodeSubmissionBusy
	}
	if _, err := repo.PendingNodeSubmission(ctx, workflowID, nodeID); err == nil {
		return domain.NodeVideoSubmissionResolutionDTO{}, domain.ErrNodeSubmissionBusy
	} else if !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
		return domain.NodeVideoSubmissionResolutionDTO{}, err
	}
	if images, ok := s.repo.(nodeImageRepository); ok {
		if _, err := images.PendingNodeImageSubmission(ctx, workflowID, nodeID); err == nil {
			return domain.NodeVideoSubmissionResolutionDTO{}, domain.ErrNodeSubmissionBusy
		} else if !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
			return domain.NodeVideoSubmissionResolutionDTO{}, err
		}
	}
	if err := s.otherVideoRunConflict(ctx, workflowID, nodeID, "admission"); err != nil {
		return domain.NodeVideoSubmissionResolutionDTO{}, err
	}
	// 固定哨兵与正常请求的摘要域分开；没有真实生成任务，运行编号与通道保持为空。
	digest := sha256.Sum256([]byte(domain.NodeVideoSubmissionClosedMissingCode))
	now := nowStr()
	record := domain.NodeSubmissionRecord{SubmissionID: submissionID, NodeID: nodeID, PayloadHash: hex.EncodeToString(digest[:]), Phase: "failed", CreatedAt: now, UpdatedAt: now, ErrorCode: domain.NodeVideoSubmissionClosedMissingCode, ErrorMessage: "原提交编号未建立生成任务，现已安全封存；可以重新发送当前任务。"}
	if err := repo.StoreNodeSubmission(ctx, workflowID, record); err != nil {
		return domain.NodeVideoSubmissionResolutionDTO{}, err
	}
	return domain.NodeVideoSubmissionResolutionDTO{Closed: true, Submission: nodeSubmissionDTO(record)}, nil
}
