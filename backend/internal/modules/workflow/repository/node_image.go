package repository

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"

	"backend/internal/database"
	"backend/internal/modules/workflow/domain"
	"github.com/jackc/pgx/v5"
)

// NodeImageRepository 只服务普通单图片任务：读取目标块和直接参考来源、
// 轻量状态投影、单节点服务端字段更新及独立受理记录。全部不经过整图 Get/Save。
type NodeImageRepository interface {
	LoadNodeImageContext(context.Context, string, string) (domain.NodeTaskContext, error)
	CommitNodeImageDrafts(context.Context, string, []domain.NodeDraftPatch, []domain.EdgeDTO, string) (domain.NodeTaskContext, error)
	LoadNodeImageStates(context.Context, string, []string) ([]domain.NodeImageStateDTO, error)
	LoadNodeImageResult(context.Context, string, string, string) (domain.NodeImageResultDTO, error)
	UpdateNodeServerState(context.Context, string, string, func(*domain.NodeDTO) (bool, error)) (domain.NodeDTO, error)
	LoadNodeImageSubmission(context.Context, string, string) (domain.NodeSubmissionRecord, error)
	StoreNodeImageSubmission(context.Context, string, domain.NodeSubmissionRecord) error
	PendingNodeImageSubmission(context.Context, string, string) (domain.NodeSubmissionRecord, error)
}

const nodeImageSubmissionNamespace = ".node-image-submissions"

// imageContext 只包含目标图片块及其直接非版本入边来源。生图只读取来源当前采用的
// 图片附件，提示词引用也只能指向这些来源；不展开历史上游或无关节点。
func (idx *nodeGraphIndex) imageContext(target string) (domain.NodeTaskContext, error) {
	if idx.file.TrashedAt != "" {
		return domain.NodeTaskContext{}, ErrNotFound
	}
	node, ok := idx.nodes[target]
	if !ok {
		return domain.NodeTaskContext{}, domain.ErrNodeNotFound
	}
	incoming := idx.incoming[target]
	if len(incoming) > 2048 {
		return domain.NodeTaskContext{}, domain.ErrInvalidGraph
	}
	result := domain.NodeTaskContext{WorkflowID: idx.file.Workflow.ID, OwnerID: idx.file.OwnerID, Name: idx.file.Workflow.Name, PreviewKind: idx.file.Workflow.PreviewKind, UpdatedAt: idx.file.Workflow.UpdatedAt, Nodes: map[string]domain.NodeDTO{}, Edges: append([]domain.EdgeDTO(nil), incoming...)}
	copy, err := cloneNodeValue(node)
	if err != nil {
		return result, err
	}
	result.Node, result.Nodes[target] = copy, copy
	type sourceVersion struct {
		ID, Role     string
		Missing      bool
		Image, Media bool
		CurrentID    string
		Attachments  []domain.AttachmentDTO
		Selected     any
	}
	sources := make([]sourceVersion, 0, len(incoming))
	for _, edge := range incoming {
		source, exists := idx.nodes[edge.From]
		if !exists {
			sources = append(sources, sourceVersion{ID: edge.From, Missing: true})
			continue
		}
		if _, loaded := result.Nodes[source.ID]; !loaded {
			clone, err := cloneNodeValue(source)
			if err != nil {
				return result, err
			}
			result.Nodes[source.ID] = clone
		}
		// 已采用的上游图片是依赖边界；来源的下一轮提示词和参数不参与本次版本。
		sources = append(sources, sourceVersion{source.ID, source.Role, false, source.ImageDisplayOnly, source.MediaDisplayOnly, source.ImageCurrentID, source.Attachments, selectedImageState(source)})
	}
	data, err := json.Marshal(struct {
		Target  string
		Sources []sourceVersion
	}{node.TaskRevision, sources})
	if err != nil {
		return result, err
	}
	sum := sha256.Sum256(data)
	result.ContentVersion = hex.EncodeToString(sum[:])
	return result, nil
}

func cloneImageGeneration(state *domain.ImageGenerationDTO) (*domain.ImageGenerationDTO, error) {
	if state == nil {
		return nil, nil
	}
	return cloneNodeValue(state)
}

func (idx *nodeGraphIndex) imageStates(ids []string) ([]domain.NodeImageStateDTO, error) {
	if idx.file.TrashedAt != "" {
		return nil, ErrNotFound
	}
	out := make([]domain.NodeImageStateDTO, 0, len(ids))
	for _, id := range ids {
		node, ok := idx.nodes[id]
		if !ok || node.Role != "image" || node.ImageDisplayOnly {
			out = append(out, domain.NodeImageStateDTO{NodeID: id, Missing: true})
			continue
		}
		state, err := cloneImageGeneration(node.ImageGeneration)
		if err != nil {
			return nil, err
		}
		out = append(out, domain.NodeImageStateDTO{NodeID: id, TaskRevision: node.TaskRevision, ImageCurrentID: node.ImageCurrentID, ImageGeneration: state})
	}
	return out, nil
}

func (idx *nodeGraphIndex) imageResult(nodeID, versionID string) (domain.NodeImageResultDTO, error) {
	if idx.file.TrashedAt != "" {
		return domain.NodeImageResultDTO{}, ErrNotFound
	}
	node, ok := idx.nodes[nodeID]
	if !ok || node.Role != "image" || node.ImageDisplayOnly {
		return domain.NodeImageResultDTO{}, domain.ErrNodeNotFound
	}
	result := domain.NodeImageResultDTO{NodeID: nodeID, TaskRevision: node.TaskRevision, ImageCurrentID: node.ImageCurrentID}
	for _, version := range node.ImageHistory {
		if version.ID == versionID {
			copy, err := cloneNodeValue(version)
			if err != nil {
				return result, err
			}
			result.Version = &copy
			break
		}
	}
	if result.Version == nil {
		return domain.NodeImageResultDTO{}, domain.ErrRunNotFound
	}
	attachments, err := cloneNodeValue(node.Attachments)
	if err != nil {
		return result, err
	}
	result.Attachments = attachments
	result.ImageGeneration, err = cloneImageGeneration(node.ImageGeneration)
	return result, err
}

// updateServerState 只在节点锁内读取当前节点并原子提交服务端字段；用户草稿保持最新值。
func updateServerState(idx *nodeGraphIndex, nodeID string, mutate func(*domain.NodeDTO) (bool, error), commit func([]domain.NodeDraftPatch, []domain.EdgeDTO) error) (domain.NodeDTO, error) {
	if idx.file.TrashedAt != "" {
		return domain.NodeDTO{}, ErrNotFound
	}
	current, ok := idx.nodes[nodeID]
	if !ok {
		return domain.NodeDTO{}, domain.ErrNodeNotFound
	}
	node, err := cloneNodeValue(current)
	if err != nil {
		return domain.NodeDTO{}, err
	}
	changed, err := mutate(&node)
	if err != nil || !changed {
		return node, err
	}
	if node.ID != nodeID {
		return domain.NodeDTO{}, domain.ErrNodeConflict
	}
	if err := commit([]domain.NodeDraftPatch{{Node: node, BaseRevision: current.TaskRevision}}, idx.incoming[nodeID]); err != nil {
		return domain.NodeDTO{}, err
	}
	return cloneNodeValue(idx.nodes[nodeID])
}

func validImageSubmission(record domain.NodeSubmissionRecord) error {
	if record.Kind != domain.NodeSubmissionKindImage {
		return domain.ErrNodeSubmissionConflict
	}
	return validateSubmission(record)
}

/* ---------- 文件存储 ---------- */

func (r *fsRepository) LoadNodeImageContext(ctx context.Context, wf, node string) (domain.NodeTaskContext, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeTaskContext{}, err
	}
	return idx.imageContext(node)
}

func (r *fsRepository) CommitNodeImageDrafts(ctx context.Context, wf string, patches []domain.NodeDraftPatch, edges []domain.EdgeDTO, target string) (domain.NodeTaskContext, error) {
	return r.commitNodeDrafts(ctx, wf, patches, edges, target, (*nodeGraphIndex).imageContext)
}

func (r *fsRepository) LoadNodeImageStates(ctx context.Context, wf string, ids []string) ([]domain.NodeImageStateDTO, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return nil, err
	}
	return idx.imageStates(ids)
}

func (r *fsRepository) LoadNodeImageResult(ctx context.Context, wf, node, version string) (domain.NodeImageResultDTO, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeImageResultDTO{}, err
	}
	return idx.imageResult(node, version)
}

func (r *fsRepository) UpdateNodeServerState(ctx context.Context, wf, nodeID string, mutate func(*domain.NodeDTO) (bool, error)) (domain.NodeDTO, error) {
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	release := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer release()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeDTO{}, err
	}
	return updateServerState(idx, nodeID, mutate, func(patches []domain.NodeDraftPatch, edges []domain.EdgeDTO) error {
		return r.commitDraftTransaction(ctx, wf, idx, patches, edges, nodeID, true)
	})
}

func (r *fsRepository) LoadNodeImageSubmission(ctx context.Context, wf, id string) (domain.NodeSubmissionRecord, error) {
	if !safeRunID(id) {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionNotFound
	}
	if err := r.nodeAccess(ctx, wf); err != nil {
		return domain.NodeSubmissionRecord{}, err
	}
	data, err := os.ReadFile(r.nodeRecordPath(ctx, wf, nodeImageSubmissionNamespace, id))
	if errors.Is(err, os.ErrNotExist) {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionNotFound
	}
	if err != nil {
		return domain.NodeSubmissionRecord{}, fmt.Errorf("read node image submission: %w", err)
	}
	var record domain.NodeSubmissionRecord
	if err := json.Unmarshal(data, &record); err != nil {
		return record, fmt.Errorf("parse node image submission: %w", err)
	}
	if record.SubmissionID != id || record.Kind != domain.NodeSubmissionKindImage {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionConflict
	}
	return record, nil
}

func (r *fsRepository) StoreNodeImageSubmission(ctx context.Context, wf string, record domain.NodeSubmissionRecord) error {
	draft, accessErr := r.LoadNodeDraft(ctx, wf, record.NodeID)
	if accessErr != nil && !errors.Is(accessErr, domain.ErrNodeNotFound) {
		return accessErr
	}
	if draft.PreviewKind != "" {
		return domain.ErrNodeWorkflowPreview
	}
	if err := validImageSubmission(record); err != nil {
		return err
	}
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	old, err := r.LoadNodeImageSubmission(ctx, wf, record.SubmissionID)
	if err != nil && !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
		return err
	}
	if err == nil {
		if err := nodeSubmissionIdentity(old, record); err != nil {
			return err
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	err = writeJSONAtomic(r.nodeRecordPath(ctx, wf, nodeImageSubmissionNamespace, record.SubmissionID), record)
	r.nodeCacheMu.Lock()
	delete(r.pendingNodeCache, "image:"+r.nodeKey(ctx, wf))
	r.nodeCacheMu.Unlock()
	return err
}

func (r *fsRepository) PendingNodeImageSubmission(ctx context.Context, wf, nodeID string) (domain.NodeSubmissionRecord, error) {
	return r.pendingSubmission(ctx, wf, nodeID, nodeImageSubmissionNamespace, "image:"+r.nodeKey(ctx, wf), "image-submission:")
}

var _ NodeImageRepository = (*fsRepository)(nil)

/* ---------- PostgreSQL ---------- */

func (r *pgRepository) LoadNodeImageContext(ctx context.Context, wf, node string) (domain.NodeTaskContext, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeTaskContext{}, err
	}
	return idx.imageContext(node)
}

func (r *pgRepository) CommitNodeImageDrafts(ctx context.Context, wf string, patches []domain.NodeDraftPatch, edges []domain.EdgeDTO, target string) (domain.NodeTaskContext, error) {
	return r.commitNodeDrafts(ctx, wf, patches, edges, target, (*nodeGraphIndex).imageContext)
}

func (r *pgRepository) LoadNodeImageStates(ctx context.Context, wf string, ids []string) ([]domain.NodeImageStateDTO, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return nil, err
	}
	return idx.imageStates(ids)
}

func (r *pgRepository) LoadNodeImageResult(ctx context.Context, wf, node, version string) (domain.NodeImageResultDTO, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeImageResultDTO{}, err
	}
	return idx.imageResult(node, version)
}

// PG 用既有逻辑版本 CAS 更新单个节点；数据库内部 JSONB 物理更新仍随聚合大小增长。
func (r *pgRepository) UpdateNodeServerState(ctx context.Context, wf, nodeID string, mutate func(*domain.NodeDTO) (bool, error)) (domain.NodeDTO, error) {
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	release := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer release()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeDTO{}, err
	}
	return updateServerState(idx, nodeID, mutate, func(patches []domain.NodeDraftPatch, edges []domain.EdgeDTO) error {
		return r.commitDraftTransaction(ctx, wf, idx, patches, edges, nodeID, true)
	})
}

func (r *pgRepository) LoadNodeImageSubmission(ctx context.Context, wf, id string) (domain.NodeSubmissionRecord, error) {
	var data []byte
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT data->'nodeImageSubmissions'->$3 FROM workflows WHERE user_id=$1 AND wf_id=$2 AND COALESCE(data->>'trashedAt','')=''`, r.ownerID(ctx), wf, id).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.NodeSubmissionRecord{}, ErrNotFound
	}
	if err != nil {
		return domain.NodeSubmissionRecord{}, fmt.Errorf("read node image submission: %w", err)
	}
	if len(data) == 0 || string(data) == "null" {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionNotFound
	}
	var record domain.NodeSubmissionRecord
	if err := json.Unmarshal(data, &record); err != nil {
		return record, fmt.Errorf("parse node image submission: %w", err)
	}
	if record.SubmissionID != id || record.Kind != domain.NodeSubmissionKindImage {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionConflict
	}
	return record, nil
}

func (r *pgRepository) StoreNodeImageSubmission(ctx context.Context, wf string, record domain.NodeSubmissionRecord) error {
	draft, accessErr := r.LoadNodeDraft(ctx, wf, record.NodeID)
	if accessErr != nil && !errors.Is(accessErr, domain.ErrNodeNotFound) {
		return accessErr
	}
	if draft.PreviewKind != "" {
		return domain.ErrNodeWorkflowPreview
	}
	if err := validImageSubmission(record); err != nil {
		return err
	}
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	old, err := r.LoadNodeImageSubmission(ctx, wf, record.SubmissionID)
	if err != nil && !errors.Is(err, domain.ErrNodeSubmissionNotFound) {
		return err
	}
	if err == nil {
		if err := nodeSubmissionIdentity(old, record); err != nil {
			return err
		}
	}
	data, err := json.Marshal(record)
	if err != nil {
		return err
	}
	tag, err := database.QuerierFrom(ctx, r.pool).Exec(ctx, `UPDATE workflows SET data=jsonb_set(data,'{nodeImageSubmissions}',COALESCE(NULLIF(data->'nodeImageSubmissions','null'::jsonb),'{}'::jsonb)||jsonb_build_object($3::text,$4::jsonb)) WHERE user_id=$1 AND wf_id=$2 AND COALESCE(data->>'trashedAt','')=''`, r.ownerID(ctx), wf, record.SubmissionID, data)
	if err != nil {
		return fmt.Errorf("store node image submission: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return ErrNotFound
	}
	return nil
}

func (r *pgRepository) PendingNodeImageSubmission(ctx context.Context, wf, nodeID string) (domain.NodeSubmissionRecord, error) {
	var data []byte
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT (SELECT value FROM jsonb_each(COALESCE(NULLIF(data->'nodeImageSubmissions','null'::jsonb),'{}'::jsonb)) WHERE value->>'nodeId'=$3 AND value->>'phase' IN ('pending','unknown') ORDER BY value->>'createdAt' DESC LIMIT 1) FROM workflows WHERE user_id=$1 AND wf_id=$2 AND COALESCE(data->>'trashedAt','')=''`, r.ownerID(ctx), wf, nodeID).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.NodeSubmissionRecord{}, ErrNotFound
	}
	if err != nil {
		return domain.NodeSubmissionRecord{}, fmt.Errorf("read pending node image submission: %w", err)
	}
	if len(data) == 0 || string(data) == "null" {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionNotFound
	}
	var record domain.NodeSubmissionRecord
	if err := json.Unmarshal(data, &record); err != nil {
		return record, fmt.Errorf("parse pending node image submission: %w", err)
	}
	return record, nil
}

var _ NodeImageRepository = (*pgRepository)(nil)
