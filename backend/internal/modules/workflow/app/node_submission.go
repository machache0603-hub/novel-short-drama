package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/publicerr"
)

// 新提交入口只依赖节点存储，不向整图 Repository.Load/Get 回退。
type nodeSubmissionRepository interface {
	LoadNodeDraft(context.Context, string, string) (domain.NodeTaskContext, error)
	LoadNodeContext(context.Context, string, string) (domain.NodeTaskContext, error)
	LoadTaskOverview(context.Context, string) (domain.NodeTaskOverview, error)
	CommitNodeDrafts(context.Context, string, []domain.NodeDraftPatch, []EdgeDTO, string) (domain.NodeTaskContext, error)
	LoadNodeSubmission(context.Context, string, string) (domain.NodeSubmissionRecord, error)
	StoreNodeSubmission(context.Context, string, domain.NodeSubmissionRecord) error
	PendingNodeSubmission(context.Context, string, string) (domain.NodeSubmissionRecord, error)
	AppendNodeResult(context.Context, string, string, domain.NodeResultDTO, ...string) (NodeDTO, error)
}

var nodeSubmissionID = regexp.MustCompile(`^[a-zA-Z0-9_-]{16,80}$`)

type nodeAdmissionKey struct {
	owner              int64
	workflowID, nodeID string
}

func nodeSubmissionKey(owner int64, workflowID, nodeID string) nodeAdmissionKey {
	return nodeAdmissionKey{owner: owner, workflowID: workflowID, nodeID: nodeID}
}

// SubmitNodeVideo 固定提交编号后先落盘本站意图，重活不占工作流提交锁。
func (s *service) SubmitNodeVideo(ctx context.Context, workflowID, nodeID string, req domain.NodeVideoSubmissionRequest) (domain.NodeVideoSubmissionDTO, error) {
	u, err := workflowUser(ctx)
	if err != nil {
		return domain.NodeVideoSubmissionDTO{}, err
	}
	if ctxutil.IsReadOnly(ctx) {
		return domain.NodeVideoSubmissionDTO{}, ErrUnauthorized
	}
	if !nodeSubmissionID.MatchString(req.SubmissionID) || req.Node.ID != nodeID || req.Node.Role != roleVideo || req.Node.MediaDisplayOnly || len(req.Inputs) > 255 || len(req.Edges) > 2048 {
		return domain.NodeVideoSubmissionDTO{}, domain.ErrInvalidNodeSubmission
	}
	repo, ok := s.repo.(nodeSubmissionRepository)
	if !ok {
		return domain.NodeVideoSubmissionDTO{}, errors.New("独立任务存储不可用")
	}
	encoded, err := json.Marshal(req)
	if err != nil {
		return domain.NodeVideoSubmissionDTO{}, domain.ErrInvalidNodeSubmission
	}
	digest := sha256.Sum256(encoded)
	hash := hex.EncodeToString(digest[:])
	key := nodeSubmissionKey(u.ID, workflowID, nodeID)
	unlock := s.lockWorkflow(ctx, workflowID)
	if old, e := repo.LoadNodeSubmission(ctx, workflowID, req.SubmissionID); e == nil {
		unlock()
		if old.NodeID == nodeID && closedMissingNodeVideoSubmission(old) {
			return nodeSubmissionDTO(old), nil
		}
		if old.NodeID != nodeID || old.PayloadHash != hash {
			return domain.NodeVideoSubmissionDTO{}, domain.ErrNodeSubmissionReuse
		}
		return s.nodeSubmissionProjection(ctx, repo, workflowID, old), nil
	} else if !errors.Is(e, domain.ErrNodeSubmissionNotFound) {
		unlock()
		return domain.NodeVideoSubmissionDTO{}, e
	}
	if _, busy := s.nodeSubmissionActive.LoadOrStore(key, req.SubmissionID); busy {
		unlock()
		return domain.NodeVideoSubmissionDTO{}, domain.ErrNodeSubmissionBusy
	}
	defer s.nodeSubmissionActive.CompareAndDelete(key, req.SubmissionID)
	if s.imageJobRunning(u.ID, workflowID, nodeID) {
		unlock()
		return domain.NodeVideoSubmissionDTO{}, domain.ErrNodeSubmissionBusy
	}
	if pending, e := repo.PendingNodeSubmission(ctx, workflowID, nodeID); e == nil && pending.SubmissionID != req.SubmissionID {
		projection := s.nodeSubmissionProjection(ctx, repo, workflowID, pending)
		if projection.Status != "failed" && projection.Status != "accepted" {
			unlock()
			return domain.NodeVideoSubmissionDTO{}, domain.ErrNodeSubmissionBusy
		}
		pending.Phase, pending.ErrorMessage, pending.UpdatedAt = projection.Status, projection.Message, nowStr()
		if e = repo.StoreNodeSubmission(ctx, workflowID, pending); e != nil {
			unlock()
			return domain.NodeVideoSubmissionDTO{}, e
		}
	} else if e != nil && !errors.Is(e, domain.ErrNodeSubmissionNotFound) {
		unlock()
		return domain.NodeVideoSubmissionDTO{}, e
	}
	if err = s.otherVideoRunConflict(ctx, workflowID, nodeID, "admission"); err != nil {
		unlock()
		return domain.NodeVideoSubmissionDTO{}, err
	}
	patches, err := s.nodeSubmissionDrafts(ctx, repo, workflowID, nodeID, req)
	if err != nil {
		unlock()
		return domain.NodeVideoSubmissionDTO{}, err
	}
	prefix, channel := "rn_", "api"
	if strings.HasPrefix(req.Node.Model, "canvas-protocol:") {
		prefix, channel = "cv_", "canvas"
	} else if strings.HasPrefix(req.Node.Model, "browser:") {
		prefix, channel = "br_", "browser"
	}
	record := domain.NodeSubmissionRecord{SubmissionID: req.SubmissionID, NodeID: nodeID, PayloadHash: hash, RunID: prefix + randHex(16), Channel: channel, Phase: "pending", CreatedAt: nowStr(), UpdatedAt: nowStr()}
	if err = repo.StoreNodeSubmission(ctx, workflowID, record); err != nil {
		unlock()
		return domain.NodeVideoSubmissionDTO{}, err
	}
	input, err := repo.CommitNodeDrafts(ctx, workflowID, patches, req.Edges, nodeID)
	if err == nil {
		err = independentScopeAllowed(input)
	}
	if err != nil {
		unlock()
		return s.rejectNodeSubmission(ctx, repo, workflowID, record, err)
	}
	record.Snapshot = &input
	if err = repo.StoreNodeSubmission(ctx, workflowID, record); err != nil {
		unlock()
		return domain.NodeVideoSubmissionDTO{}, err
	}
	unlock()
	inputContext, err := s.nodeVideoInput(ctx, input)
	if err != nil {
		return s.rejectNodeSubmission(ctx, repo, workflowID, record, err)
	}
	prepared, err := s.prepareIndependentVideo(ctx, inputContext, record.RunID)
	if err != nil {
		return s.rejectNodeSubmission(ctx, repo, workflowID, record, err)
	}
	unlock = s.lockWorkflow(ctx, workflowID)
	latest, err := repo.LoadNodeContext(ctx, workflowID, nodeID)
	if activeID, active := s.nodeSubmissionActive.Load(key); !active || activeID != req.SubmissionID {
		err = domain.ErrNodeNotFound
	}
	if err == nil && latest.ContentVersion != input.ContentVersion {
		err = domain.ErrNodeConflict
	}
	if err == nil {
		err = independentScopeAllowed(latest)
	}
	if err == nil {
		var recheck nodeVideoContext
		recheck, err = s.nodeVideoInput(ctx, latest)
		if err == nil {
			var states map[string]NodeRunDTO
			states, err = resolveNodeVideoStates(recheck)
			if err == nil && nodeInputStateVersion(states) != nodeInputStateVersion(prepared.input.States) {
				err = domain.ErrNodeConflict
			}
		}
	}
	if err != nil {
		unlock()
		prepared.release()
		return s.rejectNodeSubmission(ctx, repo, workflowID, record, err)
	}
	record.DispatchIntent, record.UpdatedAt = true, nowStr()
	if prepared.billing != nil {
		record.Billing = prepared.billing.Billing
	}
	record.FrozenExecution = prepared.frozenExecution
	if err = repo.StoreNodeSubmission(ctx, workflowID, record); err != nil {
		unlock()
		prepared.release()
		return domain.NodeVideoSubmissionDTO{}, err
	}
	runID, startErr := s.startIndependentVideo(ctx, prepared)
	if startErr == nil {
		record.Phase, record.RunID, record.UpdatedAt = "accepted", runID, nowStr()
		// 原任务已经持久化；回执索引写入失败也不能将它改判未受理。
		_ = repo.StoreNodeSubmission(context.WithoutCancel(ctx), workflowID, record)
		unlock()
		return nodeSubmissionDTO(record), nil
	}
	unlock()
	prepared.release()
	if run, e := s.RunStatus(context.WithoutCancel(ctx), workflowID, record.RunID); e == nil && run.VideoNodeID == nodeID {
		record.Phase = "accepted"
		_ = repo.StoreNodeSubmission(context.WithoutCancel(ctx), workflowID, record)
		if legacy, _ := ctx.Value(nodeVideoLegacyRequestKey{}).(bool); legacy && run.Status != "running" {
			return nodeSubmissionDTO(record), startErr
		}
		return nodeSubmissionDTO(record), nil
	}
	var business *errs.Error
	if errors.As(startErr, &business) {
		return s.rejectNodeSubmission(ctx, repo, workflowID, record, startErr)
	}
	record.Phase, record.UpdatedAt = "unknown", nowStr()
	_ = repo.StoreNodeSubmission(context.WithoutCancel(ctx), workflowID, record)
	return nodeSubmissionDTO(record), nil
}

// 只对实际采用的输出内容/身份复核，不让诊断、队号或耗时改变输入版本。
func nodeInputStateVersion(states map[string]NodeRunDTO) string {
	values := make(map[string]any, len(states))
	for id, state := range states {
		values[id] = struct{ Status, Output, AssetID, Mime, GenerationID string }{state.Status, state.Output, state.OutputAssetID, state.OutputMime, state.GenerationID}
	}
	data, _ := json.Marshal(values)
	return string(data)
}

func independentScopeAllowed(input domain.NodeTaskContext) error {
	if input.PreviewKind != "" {
		return ErrWorkflowPreview
	}
	if input.Node.ImageGeneration != nil && input.Node.ImageGeneration.Status == "running" {
		return domain.ErrNodeSubmissionBusy
	}
	for _, id := range input.ReviewNodeIDs {
		if id == input.Node.ID {
			return domain.ErrNodeSubmissionBusy
		}
	}
	if batch := input.Batch; batch != nil {
		for _, item := range batch.Items {
			if item.NodeID == input.Node.ID && (batch.Status == "running" || batch.Status == "paused" || item.Status == "review") {
				return domain.ErrNodeSubmissionBusy
			}
		}
	}
	return nil
}

func nodeSubmissionDTO(record domain.NodeSubmissionRecord) domain.NodeVideoSubmissionDTO {
	value := domain.NodeVideoSubmissionDTO{SubmissionID: record.SubmissionID, Status: record.Phase}
	if record.Phase == "accepted" {
		value.RunID = record.RunID
	}
	if record.Snapshot != nil {
		value.NodeRevision = record.Snapshot.Node.TaskRevision
		value.Revisions = make(map[string]string, len(record.Snapshot.Nodes))
		for id, node := range record.Snapshot.Nodes {
			value.Revisions[id] = node.TaskRevision
		}
	}
	if record.Phase == "failed" {
		value.Message = record.ErrorMessage
	} else if record.Phase == "unknown" {
		value.Message = "提交结果暂无法确认，请核对原任务；不会自动重复提交。"
	}
	return value
}

func (s *service) rejectNodeSubmission(ctx context.Context, repo nodeSubmissionRepository, workflowID string, record domain.NodeSubmissionRecord, reason error) (domain.NodeVideoSubmissionDTO, error) {
	record.Phase, record.UpdatedAt = "failed", nowStr()
	record.ErrorMessage = "此任务尚未受理，请检查当前任务配置后重试。"
	var business *errs.Error
	if errors.As(reason, &business) {
		record.ErrorCode = fmt.Sprintf("%d", business.Code)
		record.ErrorMessage = publicerr.API(business.Code, business.Message)
	}
	if err := repo.StoreNodeSubmission(context.WithoutCancel(ctx), workflowID, record); err != nil {
		return domain.NodeVideoSubmissionDTO{}, err
	}
	if legacy, _ := ctx.Value(nodeVideoLegacyRequestKey{}).(bool); legacy {
		return nodeSubmissionDTO(record), reason
	}
	return nodeSubmissionDTO(record), nil
}

// 查询只认原提交和原运行；不补写草稿、不恢复或重新派发。
func (s *service) NodeVideoSubmission(ctx context.Context, workflowID, nodeID, submissionID string) (domain.NodeVideoSubmissionDTO, error) {
	if _, err := workflowUser(ctx); err != nil {
		return domain.NodeVideoSubmissionDTO{}, err
	}
	if !nodeSubmissionID.MatchString(submissionID) {
		return domain.NodeVideoSubmissionDTO{}, domain.ErrInvalidNodeSubmission
	}
	repo, ok := s.repo.(nodeSubmissionRepository)
	if !ok {
		return domain.NodeVideoSubmissionDTO{}, domain.ErrInvalidNodeSubmission
	}
	record, err := repo.LoadNodeSubmission(ctx, workflowID, submissionID)
	if err != nil {
		return domain.NodeVideoSubmissionDTO{}, err
	}
	if record.NodeID != nodeID {
		return domain.NodeVideoSubmissionDTO{}, domain.ErrNodeSubmissionNotFound
	}
	return s.nodeSubmissionProjection(ctx, repo, workflowID, record), nil
}

func (s *service) nodeSubmissionProjection(ctx context.Context, repo nodeSubmissionRepository, workflowID string, record domain.NodeSubmissionRecord) domain.NodeVideoSubmissionDTO {
	if record.Phase != "pending" && record.Phase != "unknown" {
		return nodeSubmissionDTO(record)
	}
	run, readErr := s.RunStatus(ctx, workflowID, record.RunID)
	if readErr == nil && run.VideoNodeID == record.NodeID {
		record.Phase = "accepted"
		return nodeSubmissionDTO(record)
	}
	if original, err := repo.LoadNodeDraft(ctx, workflowID, record.NodeID); err == nil {
		for _, result := range original.Node.ResultHistory {
			if result.RunID == record.RunID {
				record.Phase = "accepted"
				return nodeSubmissionDTO(record)
			}
		}
	}
	u, _ := workflowUser(ctx)
	if id, active := s.nodeSubmissionActive.Load(nodeSubmissionKey(u.ID, workflowID, record.NodeID)); active && id == record.SubmissionID {
		return nodeSubmissionDTO(record)
	}
	if !record.DispatchIntent {
		// 尚未授予派发许可且准备已结束，才能确认未受理；旧job缺失不是该证据。
		record.Phase, record.ErrorMessage = "failed", "本次提交已中断，尚未建立生成任务；可以检查当前草稿后重新发送。"
		return nodeSubmissionDTO(record)
	}
	record.Phase = "unknown"
	return nodeSubmissionDTO(record)
}
