package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"backend/internal/database"
	"backend/internal/modules/workflow/domain"
	"github.com/jackc/pgx/v5"
)

func (r *pgRepository) nodeKey(ctx context.Context, id string) string {
	return fmt.Sprintf("%d:%s", r.ownerID(ctx), id)
}

// 状态轮询只读取逻辑版本，不下载整份 JSONB；数据库内部 JSONB 更新仍有其物理成本。
func (r *pgRepository) nodeIndex(ctx context.Context, id string) (*nodeGraphIndex, error) {
	var updated, trashed string
	var sequence uint64
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT COALESCE(data->'workflow'->>'updatedAt',''),COALESCE(data->>'trashedAt',''),COALESCE((data->>'nodeDraftSequence')::bigint,0) FROM workflows WHERE user_id=$1 AND wf_id=$2`, r.ownerID(ctx), id).Scan(&updated, &trashed, &sequence)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("read node index version: %w", err)
	}
	version := updated + ":" + strconv.FormatUint(sequence, 10) + ":" + trashed
	key := r.nodeKey(ctx, id)
	r.nodeCacheMu.Lock()
	idx := r.nodeCache[key]
	r.nodeCacheClock++
	clock := r.nodeCacheClock
	if idx != nil && idx.databaseVersion == version {
		idx.lastUsed = clock
		r.nodeCacheMu.Unlock()
		return idx, nil
	}
	r.nodeCacheMu.Unlock()
	var data []byte
	err = database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT data FROM workflows WHERE user_id=$1 AND wf_id=$2`, r.ownerID(ctx), id).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("read node index: %w", err)
	}
	var file WorkflowFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("parse node index: %w", err)
	}
	file.OwnerID = r.ownerID(ctx)
	idx = buildNodeIndex(file)
	idx.bytes = int64(len(data))
	idx.lastUsed = clock
	idx.databaseVersion = file.Workflow.UpdatedAt + ":" + strconv.FormatUint(file.NodeDraftSequence, 10) + ":" + file.TrashedAt
	r.cacheNodeIndex(key, idx)
	return idx, nil
}

func (r *pgRepository) LoadNodeContext(ctx context.Context, wf, node string) (domain.NodeTaskContext, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeTaskContext{}, err
	}
	return idx.context(node)
}

func (r *pgRepository) LoadTaskOverview(ctx context.Context, wf string) (domain.NodeTaskOverview, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeTaskOverview{}, err
	}
	return idx.taskOverview()
}

func replacementEdges(idx *nodeGraphIndex, tx nodeDraftTransaction) []domain.EdgeDTO {
	changed := map[string][]domain.EdgeDTO{}
	for id, edges := range idx.edgeOverrides {
		changed[id] = edges
	}
	changed[tx.TargetID] = tx.Edges
	for _, patch := range tx.Patches {
		if patch.ReplaceIncoming {
			changed[patch.Node.ID] = patch.Incoming
		}
	}
	edges := make([]domain.EdgeDTO, 0, len(idx.file.Workflow.Edges)+len(tx.Edges))
	for _, edge := range idx.file.Workflow.Edges {
		if _, replace := changed[edge.To]; edge.Kind == "version" || !replace {
			edges = append(edges, edge)
		}
	}
	// 每个目标节点的入边顺序保留；不同目标间的交错不参与引用顺序。
	for _, node := range idx.file.Workflow.Nodes {
		for _, edge := range changed[node.ID] {
			if edge.To == node.ID && edge.Kind != "version" {
				edges = append(edges, edge)
			}
		}
		delete(changed, node.ID)
	}
	for _, patch := range tx.Patches {
		for _, edge := range changed[patch.Node.ID] {
			if edge.To == patch.Node.ID && edge.Kind != "version" {
				edges = append(edges, edge)
			}
		}
		delete(changed, patch.Node.ID)
	}
	return edges
}

func (r *pgRepository) CommitNodeDrafts(ctx context.Context, wf string, patches []domain.NodeDraftPatch, edges []domain.EdgeDTO, target string) (domain.NodeTaskContext, error) {
	return r.commitNodeDrafts(ctx, wf, patches, edges, target, (*nodeGraphIndex).context)
}

func (r *pgRepository) commitNodeDrafts(ctx context.Context, wf string, patches []domain.NodeDraftPatch, edges []domain.EdgeDTO, target string, view func(*nodeGraphIndex, string) (domain.NodeTaskContext, error)) (domain.NodeTaskContext, error) {
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	release := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer release()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeTaskContext{}, err
	}
	if idx.file.TrashedAt != "" {
		return domain.NodeTaskContext{}, ErrNotFound
	}
	if idx.file.Workflow.PreviewKind != "" {
		return domain.NodeTaskContext{}, domain.ErrNodeWorkflowPreview
	}
	if err := validateNodePatches(idx, patches); err != nil {
		return domain.NodeTaskContext{}, err
	}
	if sameNodeDrafts(idx, patches, edges, target) {
		return view(idx, target)
	}
	if err := r.commitDraftTransaction(ctx, wf, idx, patches, edges, target); err != nil {
		return domain.NodeTaskContext{}, err
	}
	return view(idx, target)
}

func (r *pgRepository) commitDraftTransaction(ctx context.Context, wf string, idx *nodeGraphIndex, patches []domain.NodeDraftPatch, edges []domain.EdgeDTO, target string, serverResult ...bool) error {
	copyPatches, err := cloneNodeValue(patches)
	if err != nil {
		return err
	}
	tx := nodeDraftTransaction{ServerResult: len(serverResult) > 0 && serverResult[0], Sequence: idx.sequence + 1, Patches: copyPatches, Edges: append([]domain.EdgeDTO(nil), edges...), TargetID: target, UpdatedAt: time.Now().UTC().Format(time.RFC3339Nano)}
	changedIncoming := map[string][]domain.EdgeDTO{target: edges}
	for _, patch := range patches {
		if patch.ReplaceIncoming {
			changedIncoming[patch.Node.ID] = patch.Incoming
		}
	}
	nodes := make([]domain.NodeDTO, 0, len(copyPatches))
	for i, patch := range copyPatches {
		incoming, changed := changedIncoming[patch.Node.ID]
		if !changed {
			incoming = idx.incoming[patch.Node.ID]
		}
		patch.Node.TaskRevision = domain.NodeTaskRevision(patch.Node, incoming...)
		old, exists := idx.nodes[patch.Node.ID]
		if !idx.protected[patch.Node.ID] && (tx.ServerResult || patch.Node.ID != target && exists && domain.NodeTaskRevision(old, idx.incoming[patch.Node.ID]...) == patch.Node.TaskRevision) {
			patch.Node.TaskRevision = ""
		}
		tx.Patches[i].Node = patch.Node
		nodes = append(nodes, patch.Node)
	}
	data, err := json.Marshal(nodes)
	if err != nil {
		return err
	}
	edgeData, err := json.Marshal(replacementEdges(idx, tx))
	if err != nil {
		return err
	}
	tag, err := database.QuerierFrom(ctx, r.pool).Exec(ctx, `UPDATE workflows w SET data=jsonb_set(jsonb_set(jsonb_set(jsonb_set(w.data,'{workflow,nodes}',
	 (SELECT COALESCE(jsonb_agg(COALESCE((SELECT p FROM jsonb_array_elements($3::jsonb) p WHERE p->>'id'=n->>'id'),n) ORDER BY ord),'[]'::jsonb) FROM jsonb_array_elements(COALESCE(w.data->'workflow'->'nodes','[]'::jsonb)) WITH ORDINALITY a(n,ord)) ||
	 (SELECT COALESCE(jsonb_agg(p),'[]'::jsonb) FROM jsonb_array_elements($3::jsonb) p WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(w.data->'workflow'->'nodes','[]'::jsonb)) n WHERE n->>'id'=p->>'id'))),
	 '{workflow,edges}',$4::jsonb),'{workflow,updatedAt}',to_jsonb($5::text)),'{nodeDraftSequence}',to_jsonb($6::bigint)),updated_at=now()
	 WHERE user_id=$1 AND wf_id=$2 AND COALESCE(w.data->>'trashedAt','')='' AND COALESCE(w.data->'workflow'->>'updatedAt','')=$7 AND COALESCE((w.data->>'nodeDraftSequence')::bigint,0)=$8`, r.ownerID(ctx), wf, data, edgeData, tx.UpdatedAt, tx.Sequence, idx.file.Workflow.UpdatedAt, idx.sequence)
	if err != nil {
		return fmt.Errorf("commit node drafts: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return domain.ErrNodeConflict
	}
	applyDraftTransaction(idx, tx)
	idx.databaseVersion = tx.UpdatedAt + ":" + strconv.FormatUint(tx.Sequence, 10) + ":"
	idx.bytes += int64(len(data))
	r.cacheNodeIndex(r.nodeKey(ctx, wf), idx)
	return nil
}

func (r *pgRepository) LoadNodeSubmission(ctx context.Context, wf, id string) (domain.NodeSubmissionRecord, error) {
	var data []byte
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT data->'nodeSubmissions'->$3 FROM workflows WHERE user_id=$1 AND wf_id=$2 AND COALESCE(data->>'trashedAt','')=''`, r.ownerID(ctx), wf, id).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.NodeSubmissionRecord{}, ErrNotFound
	}
	if err != nil {
		return domain.NodeSubmissionRecord{}, fmt.Errorf("read node submission: %w", err)
	}
	if len(data) == 0 || string(data) == "null" {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionNotFound
	}
	var record domain.NodeSubmissionRecord
	if err := json.Unmarshal(data, &record); err != nil {
		return record, fmt.Errorf("parse node submission: %w", err)
	}
	return record, nil
}

func (r *pgRepository) StoreNodeSubmission(ctx context.Context, wf string, record domain.NodeSubmissionRecord) error {
	draft, accessErr := r.LoadNodeDraft(ctx, wf, record.NodeID)
	if accessErr != nil && !errors.Is(accessErr, domain.ErrNodeNotFound) {
		return accessErr
	}
	if draft.PreviewKind != "" {
		return domain.ErrNodeWorkflowPreview
	}
	if err := validateSubmission(record); err != nil {
		return err
	}
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	old, err := r.LoadNodeSubmission(ctx, wf, record.SubmissionID)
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
	tag, err := database.QuerierFrom(ctx, r.pool).Exec(ctx, `UPDATE workflows SET data=jsonb_set(data,'{nodeSubmissions}',COALESCE(NULLIF(data->'nodeSubmissions','null'::jsonb),'{}'::jsonb)||jsonb_build_object($3::text,$4::jsonb)) WHERE user_id=$1 AND wf_id=$2 AND COALESCE(data->>'trashedAt','')=''`, r.ownerID(ctx), wf, record.SubmissionID, data)
	if err != nil {
		return fmt.Errorf("store node submission: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return ErrNotFound
	}
	return nil
}

func (r *pgRepository) StoreIndependentRun(ctx context.Context, wf string, run domain.RunDTO) error {
	if err := validateIndependentRun(run); err != nil {
		return err
	}
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	old, err := r.LoadIndependentRun(ctx, wf, run.ID)
	if err != nil && !errors.Is(err, ErrRunNotFound) {
		return err
	}
	if err == nil && (old.VideoNodeID != run.VideoNodeID || old.Status != "running" && old.Status != run.Status) {
		return domain.ErrNodeSubmissionConflict
	}
	data, err := json.Marshal(run)
	if err != nil {
		return err
	}
	tag, err := database.QuerierFrom(ctx, r.pool).Exec(ctx, `UPDATE workflows SET data=jsonb_set(data,'{independentRuns}',COALESCE(NULLIF(data->'independentRuns','null'::jsonb),'{}'::jsonb)||jsonb_build_object($3::text,$4::jsonb)) WHERE user_id=$1 AND wf_id=$2 AND COALESCE(data->>'trashedAt','')=''`, r.ownerID(ctx), wf, run.ID, data)
	if err != nil {
		return fmt.Errorf("store independent run: %w", err)
	}
	if tag.RowsAffected() != 1 {
		return ErrNotFound
	}
	return nil
}

func (r *pgRepository) LoadIndependentRun(ctx context.Context, wf, id string) (domain.RunDTO, error) {
	var data []byte
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT data->'independentRuns'->$3 FROM workflows WHERE user_id=$1 AND wf_id=$2 AND COALESCE(data->>'trashedAt','')=''`, r.ownerID(ctx), wf, id).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.RunDTO{}, ErrNotFound
	}
	if err != nil {
		return domain.RunDTO{}, fmt.Errorf("read independent run: %w", err)
	}
	if len(data) == 0 || string(data) == "null" {
		return domain.RunDTO{}, ErrRunNotFound
	}
	var run domain.RunDTO
	if err := json.Unmarshal(data, &run); err != nil {
		return run, fmt.Errorf("parse independent run: %w", err)
	}
	return run, nil
}

func (r *pgRepository) ListIndependentRuns(ctx context.Context, wf string) ([]domain.RunDTO, error) {
	var data []byte
	err := database.QuerierFrom(ctx, r.pool).QueryRow(ctx, `SELECT COALESCE((SELECT jsonb_agg(value) FROM jsonb_each(COALESCE(NULLIF(data->'independentRuns','null'::jsonb),'{}'::jsonb))),'[]'::jsonb) FROM workflows WHERE user_id=$1 AND wf_id=$2 AND COALESCE(data->>'trashedAt','')=''`, r.ownerID(ctx), wf).Scan(&data)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("list independent runs: %w", err)
	}
	runs := []domain.RunDTO{}
	if err := json.Unmarshal(data, &runs); err != nil {
		return nil, err
	}
	return runs, nil
}

func (r *pgRepository) AppendNodeResult(ctx context.Context, wf, nodeID string, result domain.NodeResultDTO, expectedSelection ...string) (domain.NodeDTO, error) {
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	release := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer release()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeDTO{}, err
	}
	if idx.file.TrashedAt != "" {
		return domain.NodeDTO{}, ErrNotFound
	}
	node, ok := idx.nodes[nodeID]
	if !ok {
		return domain.NodeDTO{}, domain.ErrNodeNotFound
	}
	node, err = cloneNodeValue(node)
	if err != nil {
		return domain.NodeDTO{}, err
	}
	for _, old := range node.ResultHistory {
		if old.ID == result.ID {
			if old.RunID != result.RunID || old.State.GenerationID != result.State.GenerationID || old.State.OutputAssetID != result.State.OutputAssetID {
				return domain.NodeDTO{}, domain.ErrNodeConflict
			}
			return node, nil
		}
	}
	node.ResultHistory = append(node.ResultHistory, result)
	if len(expectedSelection) > 0 && node.ResultCurrentID == expectedSelection[0] {
		node.ResultCurrentID = ""
	}
	if err := r.commitDraftTransaction(ctx, wf, idx, []domain.NodeDraftPatch{{Node: node, BaseRevision: node.TaskRevision}}, idx.incoming[nodeID], nodeID, true); err != nil {
		return domain.NodeDTO{}, err
	}
	return cloneNodeValue(idx.nodes[nodeID])
}

var _ NodeRepository = (*pgRepository)(nil)

func (r *pgRepository) LoadNodeDraft(ctx context.Context, wf, nodeID string) (domain.NodeTaskContext, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeTaskContext{}, err
	}
	return idx.draftContext(nodeID)
}
