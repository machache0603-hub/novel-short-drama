package repository

import (
	"backend/internal/pkg/keylock"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"backend/internal/modules/workflow/domain"
)

const nodeIndexBudget = int64(128 << 20)
const nodeIndexEntries = 32

type nodeIndexCache struct {
	independentRunCache map[string]*independentNodeRuns
	storedNodeRuns      map[string]*storedNodeRuns
	pendingNodeCache    map[string]*pendingNodeIndex
	nodeLocks           keylock.Locks
	nodeCacheMu         sync.Mutex
	nodeCache           map[string]*nodeGraphIndex
	nodeCacheClock      uint64
	nodeCacheBytes      int64
}

type nodeFileStamp struct {
	base   os.FileInfo
	drafts os.FileInfo
}

type nodeDraftTransaction struct {
	ServerResult bool                    `json:"serverResult,omitempty"`
	Sequence     uint64                  `json:"sequence"`
	Patches      []domain.NodeDraftPatch `json:"patches"`
	Edges        []domain.EdgeDTO        `json:"edges"`
	TargetID     string                  `json:"targetId"`
	UpdatedAt    string                  `json:"updatedAt"`
}

func sameNodeFile(a, b os.FileInfo) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return a.Size() == b.Size() && a.ModTime().Equal(b.ModTime()) && os.SameFile(a, b)
}

func (r *fsRepository) nodeKey(ctx context.Context, id string) string {
	return fmt.Sprintf("%d:%s", r.ownerID(ctx), id)
}

func (r *fsRepository) nodeDraftDir(ctx context.Context, id string) string {
	return filepath.Join(r.ownerRoot(ctx), ".node-drafts", id)
}

func (r *fsRepository) nodeStamp(ctx context.Context, id string) (nodeFileStamp, error) {
	if err := ctx.Err(); err != nil {
		return nodeFileStamp{}, err
	}
	if !safeRunID(id) {
		return nodeFileStamp{}, ErrNotFound
	}
	base, err := os.Stat(r.path(ctx, id))
	if errors.Is(err, os.ErrNotExist) {
		return nodeFileStamp{}, ErrNotFound
	}
	if err != nil {
		return nodeFileStamp{}, fmt.Errorf("stat workflow: %w", err)
	}
	drafts, err := os.Stat(r.nodeDraftDir(ctx, id))
	if errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	return nodeFileStamp{base: base, drafts: drafts}, err
}

// 调用方持有此 owner/workflow 的 nodeLocks，缓存对象不会逃逸。
func (r *fsRepository) nodeIndex(ctx context.Context, id string) (*nodeGraphIndex, error) {
	stamp, err := r.nodeStamp(ctx, id)
	if err != nil {
		return nil, err
	}
	key := r.nodeKey(ctx, id)
	r.nodeCacheMu.Lock()
	idx := r.nodeCache[key]
	r.nodeCacheClock++
	clock := r.nodeCacheClock
	if idx != nil && sameNodeFile(idx.stamp.base, stamp.base) && sameNodeFile(idx.stamp.drafts, stamp.drafts) {
		idx.lastUsed = clock
		r.nodeCacheMu.Unlock()
		return idx, nil
	}
	r.nodeCacheMu.Unlock()
	// 只有冷读/整图变更才解析整个旧文件；热提交只按目标依赖读索引。
	f, err := r.loadBaseForOwner(ctx, id)
	if err != nil {
		return nil, err
	}
	idx = buildNodeIndex(f)
	idx.bytes = stamp.base.Size()
	entries, err := os.ReadDir(r.nodeDraftDir(ctx, id))
	if errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	if err != nil {
		return nil, fmt.Errorf("read node draft records: %w", err)
	}
	// 固定宽度单调序号保证跨重启按原提交顺序重放本地草稿，不涉及执行派发。
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		seq, parseErr := strconv.ParseUint(strings.TrimSuffix(entry.Name(), ".json"), 10, 64)
		if parseErr != nil {
			return nil, fmt.Errorf("invalid node draft record: %w", domain.ErrNodeConflict)
		}
		if seq <= f.NodeDraftSequence {
			continue
		}
		data, readErr := os.ReadFile(filepath.Join(r.nodeDraftDir(ctx, id), entry.Name()))
		if readErr != nil {
			return nil, fmt.Errorf("read node draft record: %w", readErr)
		}
		var tx nodeDraftTransaction
		if err := json.Unmarshal(data, &tx); err != nil {
			return nil, fmt.Errorf("parse node draft record: %w", err)
		}
		if tx.Sequence != seq || seq != idx.sequence+1 {
			return nil, fmt.Errorf("node draft sequence: %w", domain.ErrNodeConflict)
		}
		if err := validateNodePatches(idx, tx.Patches); err != nil {
			return nil, err
		}
		applyDraftTransaction(idx, tx)
		idx.bytes += int64(len(data))
	}
	final, err := r.nodeStamp(ctx, id)
	if err != nil {
		return nil, err
	}
	if !sameNodeFile(stamp.base, final.base) || !sameNodeFile(stamp.drafts, final.drafts) {
		return nil, domain.ErrNodeConflict
	}
	idx.stamp, idx.lastUsed = final, clock
	r.cacheNodeIndex(key, idx)
	return idx, nil
}

func (r *nodeIndexCache) cacheNodeIndex(key string, idx *nodeGraphIndex) {
	r.nodeCacheMu.Lock()
	defer r.nodeCacheMu.Unlock()
	if r.nodeCache == nil {
		r.nodeCache = map[string]*nodeGraphIndex{}
	}
	if old := r.nodeCache[key]; old != nil {
		r.nodeCacheBytes -= old.accountedBytes
		delete(r.nodeCache, key)
	}
	if idx.bytes > nodeIndexBudget {
		return
	}
	for len(r.nodeCache) >= nodeIndexEntries || r.nodeCacheBytes+idx.bytes > nodeIndexBudget {
		oldKey := ""
		oldClock := ^uint64(0)
		for candidate, value := range r.nodeCache {
			if value.lastUsed < oldClock {
				oldKey, oldClock = candidate, value.lastUsed
			}
		}
		if oldKey == "" {
			break
		}
		r.nodeCacheBytes -= r.nodeCache[oldKey].accountedBytes
		delete(r.nodeCache, oldKey)
	}
	idx.accountedBytes = idx.bytes
	r.nodeCache[key] = idx
	r.nodeCacheBytes += idx.accountedBytes
}

func (r *fsRepository) invalidateNodeIndex(ctx context.Context, id string) {
	r.nodeCacheMu.Lock()
	defer r.nodeCacheMu.Unlock()
	key := r.nodeKey(ctx, id)
	if old := r.nodeCache[key]; old != nil {
		r.nodeCacheBytes -= old.accountedBytes
		delete(r.nodeCache, key)
	}
}

func applyDraftTransaction(idx *nodeGraphIndex, tx nodeDraftTransaction) {
	previousVersions := map[string]string{}
	for _, patch := range tx.Patches {
		if old, exists := idx.nodes[patch.Node.ID]; exists {
			previousVersions[patch.Node.ID] = domain.NodeTaskRevision(old, idx.incoming[patch.Node.ID]...)
		}
	}
	changed := map[string][]domain.EdgeDTO{tx.TargetID: tx.Edges}
	for _, patch := range tx.Patches {
		if patch.ReplaceIncoming {
			changed[patch.Node.ID] = patch.Incoming
		}
	}
	for id, incoming := range changed {
		next := make([]domain.EdgeDTO, 0, len(incoming))
		for _, edge := range incoming {
			if edge.Kind != "version" && edge.To == id {
				next = append(next, edge)
			}
		}
		idx.incoming[id] = next
		idx.edgeOverrides[id] = next
	}
	for _, patch := range tx.Patches {
		node := patch.Node
		node.TaskRevision = domain.NodeTaskRevision(node, idx.incoming[node.ID]...)
		for _, result := range node.ResultHistory {
			idx.resultOwners[result.ID] = node.ID
		}
		protected := idx.protected[node.ID] || (!tx.ServerResult && (node.ID == tx.TargetID || previousVersions[node.ID] != node.TaskRevision))
		idx.nodes[node.ID], idx.overview[node.ID], idx.protected[node.ID] = node, lightTaskNode(node), protected
		if !protected {
			node.TaskRevision = ""
		}
		if pos, exists := idx.positions[node.ID]; exists {
			idx.file.Workflow.Nodes[pos] = node
		} else {
			idx.positions[node.ID] = len(idx.file.Workflow.Nodes)
			idx.file.Workflow.Nodes = append(idx.file.Workflow.Nodes, node)
		}
	}
	idx.sequence, idx.file.NodeDraftSequence = tx.Sequence, tx.Sequence
	idx.file.Workflow.UpdatedAt = tx.UpdatedAt
}

func (r *fsRepository) LoadNodeContext(ctx context.Context, wf, node string) (domain.NodeTaskContext, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeTaskContext{}, err
	}
	return idx.context(node)
}

func (r *fsRepository) LoadTaskOverview(ctx context.Context, wf string) (domain.NodeTaskOverview, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeTaskOverview{}, err
	}
	return idx.taskOverview()
}

func (r *fsRepository) CommitNodeDrafts(ctx context.Context, wf string, patches []domain.NodeDraftPatch, edges []domain.EdgeDTO, target string) (domain.NodeTaskContext, error) {
	return r.commitNodeDrafts(ctx, wf, patches, edges, target, (*nodeGraphIndex).context)
}

// 写入与视频相同；仅返回值按调用方任务类型投影输入闭包。
func (r *fsRepository) commitNodeDrafts(ctx context.Context, wf string, patches []domain.NodeDraftPatch, edges []domain.EdgeDTO, target string, view func(*nodeGraphIndex, string) (domain.NodeTaskContext, error)) (domain.NodeTaskContext, error) {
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

func (r *fsRepository) commitDraftTransaction(ctx context.Context, wf string, idx *nodeGraphIndex, patches []domain.NodeDraftPatch, edges []domain.EdgeDTO, target string, serverResult ...bool) error {
	copyPatches, err := cloneNodeValue(patches)
	if err != nil {
		return err
	}
	copyEdges := append([]domain.EdgeDTO(nil), edges...)
	tx := nodeDraftTransaction{ServerResult: len(serverResult) > 0 && serverResult[0], Sequence: idx.sequence + 1, Patches: copyPatches, Edges: copyEdges, TargetID: target, UpdatedAt: time.Now().UTC().Format(time.RFC3339Nano)}

	if err := ctx.Err(); err != nil {
		return err
	}
	path := filepath.Join(r.nodeDraftDir(ctx, wf), fmt.Sprintf("%020d.json", tx.Sequence))
	if err := writeJSONAtomic(path, tx); err != nil {
		return fmt.Errorf("commit node drafts: %w", err)
	}
	// 先持久化，再更新派生索引；重启只重建草稿，不会提交任何上游请求。
	applyDraftTransaction(idx, tx)
	idx.stamp, err = r.nodeStamp(ctx, wf)
	if err != nil {
		r.invalidateNodeIndex(ctx, wf)
		return err
	}
	data, _ := json.Marshal(tx)

	idx.bytes += int64(len(data))
	r.cacheNodeIndex(r.nodeKey(ctx, wf), idx)
	return nil
}

// 全图兼容入口合并已提交的节点事务；该入口自身允许 O(N)，独立提交不调用它。
func (r *fsRepository) loadForOwner(ctx context.Context, id string) (workflowFile, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, id)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, id)
	if err != nil {
		return workflowFile{}, err
	}
	f, err := materializeNodeDefinition(idx)
	f.OwnerID = idx.file.OwnerID
	return f, err
}

func (r *fsRepository) checkDefinitionVersions(ctx context.Context, f *WorkflowFile) error {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, f.Workflow.ID)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, f.Workflow.ID)
	if errors.Is(err, ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	return checkStoredNodeVersions(f, idx)
}

func (r *fsRepository) pruneNodeDrafts(ctx context.Context, id string, sequence uint64) {
	entries, err := os.ReadDir(r.nodeDraftDir(ctx, id))
	if err != nil {
		return
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		n, err := strconv.ParseUint(strings.TrimSuffix(entry.Name(), ".json"), 10, 64)
		if err == nil && n <= sequence {
			_ = os.Remove(filepath.Join(r.nodeDraftDir(ctx, id), entry.Name()))
		}
	}
	r.invalidateNodeIndex(ctx, id)
}

func (r *fsRepository) nodeRecordPath(ctx context.Context, wf, namespace, id string) string {
	return filepath.Join(r.ownerRoot(ctx), namespace, wf, id+".json")
}

func (r *fsRepository) LoadNodeSubmission(ctx context.Context, wf, id string) (domain.NodeSubmissionRecord, error) {
	if !safeRunID(id) {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionNotFound
	}
	if err := r.nodeAccess(ctx, wf); err != nil {
		return domain.NodeSubmissionRecord{}, err
	}
	data, err := os.ReadFile(r.nodeRecordPath(ctx, wf, ".node-submissions", id))
	if errors.Is(err, os.ErrNotExist) {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionNotFound
	}
	if err != nil {
		return domain.NodeSubmissionRecord{}, fmt.Errorf("read node submission: %w", err)
	}
	var record domain.NodeSubmissionRecord
	if err := json.Unmarshal(data, &record); err != nil {
		return record, fmt.Errorf("parse node submission: %w", err)
	}
	if record.SubmissionID != id {
		return domain.NodeSubmissionRecord{}, domain.ErrNodeSubmissionConflict
	}
	return record, nil
}

func (r *fsRepository) StoreNodeSubmission(ctx context.Context, wf string, record domain.NodeSubmissionRecord) error {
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
	if err := ctx.Err(); err != nil {
		return err
	}
	err = writeJSONAtomic(r.nodeRecordPath(ctx, wf, ".node-submissions", record.SubmissionID), record)
	r.nodeCacheMu.Lock()
	delete(r.pendingNodeCache, r.nodeKey(ctx, wf))
	r.nodeCacheMu.Unlock()
	return err
}

func (r *fsRepository) StoreIndependentRun(ctx context.Context, wf string, run domain.RunDTO) error {
	if err := validateIndependentRun(run); err != nil {
		return err
	}
	unlock := r.writeLocks.Lock(r.ownerID(ctx))
	defer unlock()
	if err := r.nodeAccess(ctx, wf); err != nil {
		return err
	}
	old, err := r.LoadIndependentRun(ctx, wf, run.ID)
	if err != nil && !errors.Is(err, ErrRunNotFound) {
		return err
	}
	if err == nil && (old.VideoNodeID != run.VideoNodeID || old.Status != "running" && old.Status != run.Status) {
		return domain.ErrNodeSubmissionConflict
	}
	return writeJSONAtomic(r.nodeRecordPath(ctx, wf, ".node-runs", run.ID), run)
}

func (r *fsRepository) LoadIndependentRun(ctx context.Context, wf, id string) (domain.RunDTO, error) {
	if !safeRunID(id) {
		return domain.RunDTO{}, ErrRunNotFound
	}
	if err := r.nodeAccess(ctx, wf); err != nil {
		return domain.RunDTO{}, err
	}
	data, err := os.ReadFile(r.nodeRecordPath(ctx, wf, ".node-runs", id))
	if errors.Is(err, os.ErrNotExist) {
		return domain.RunDTO{}, ErrRunNotFound
	}
	if err != nil {
		return domain.RunDTO{}, fmt.Errorf("read independent run: %w", err)
	}
	var run domain.RunDTO
	if err := json.Unmarshal(data, &run); err != nil {
		return run, fmt.Errorf("parse independent run: %w", err)
	}
	if run.ID != id {
		return domain.RunDTO{}, ErrRunNotFound
	}
	return run, nil
}

func (r *fsRepository) ListIndependentRuns(ctx context.Context, wf string) ([]domain.RunDTO, error) {
	if err := r.nodeAccess(ctx, wf); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(filepath.Dir(r.nodeRecordPath(ctx, wf, ".node-runs", "index")))
	if errors.Is(err, os.ErrNotExist) {
		return []domain.RunDTO{}, nil
	}
	if err != nil {
		return nil, err
	}
	runs := []domain.RunDTO{}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") || strings.HasPrefix(entry.Name(), ".") {
			continue
		}
		run, err := r.LoadIndependentRun(ctx, wf, strings.TrimSuffix(entry.Name(), ".json"))
		if err != nil {
			return nil, err
		}
		runs = append(runs, run)
	}
	sort.Slice(runs, func(i, j int) bool { return runs[i].StartedAt > runs[j].StartedAt })
	return runs, nil
}

var _ NodeRepository = (*fsRepository)(nil)

func nodeLockKey(key string) int64 {
	sum := sha256.Sum256([]byte(key))
	return int64(binary.LittleEndian.Uint64(sum[:8]))
}

func materializeNodeDefinition(idx *nodeGraphIndex) (WorkflowFile, error) {
	f, err := cloneNodeValue(idx.file)
	if err != nil {
		return f, err
	}
	if len(idx.edgeOverrides) == 0 {
		return f, nil
	}
	edges := make([]domain.EdgeDTO, 0, len(f.Workflow.Edges))
	for _, edge := range f.Workflow.Edges {
		if _, overridden := idx.edgeOverrides[edge.To]; edge.Kind == "version" || !overridden {
			edges = append(edges, edge)
		}
	}
	ids := make([]string, 0, len(idx.edgeOverrides))
	for id := range idx.edgeOverrides {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		edges = append(edges, idx.edgeOverrides[id]...)
	}
	f.Workflow.Edges = edges
	return f, nil
}

func (r *fsRepository) AppendNodeResult(ctx context.Context, wf, nodeID string, result domain.NodeResultDTO, expectedSelection ...string) (domain.NodeDTO, error) {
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
	patches := []domain.NodeDraftPatch{{Node: node, BaseRevision: node.TaskRevision}}
	if err := r.commitDraftTransaction(ctx, wf, idx, patches, idx.incoming[nodeID], nodeID, true); err != nil {
		return domain.NodeDTO{}, err
	}
	return cloneNodeValue(idx.nodes[nodeID])
}

// 用于独立档案鉴权，不复制整张画布的节点索引。
func (r *fsRepository) nodeAccess(ctx context.Context, wf string) error {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return err
	}
	if idx.file.TrashedAt != "" {
		return ErrNotFound
	}
	return nil
}

func (r *fsRepository) LoadNodeDraft(ctx context.Context, wf, nodeID string) (domain.NodeTaskContext, error) {
	unlock := r.nodeLocks.Lock(nodeLockKey(r.nodeKey(ctx, wf)))
	defer unlock()
	idx, err := r.nodeIndex(ctx, wf)
	if err != nil {
		return domain.NodeTaskContext{}, err
	}
	return idx.draftContext(nodeID)
}
