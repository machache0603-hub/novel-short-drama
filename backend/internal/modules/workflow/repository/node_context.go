package repository

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"backend/internal/modules/workflow/domain"
)

// NodeRepository 的读取不经过整图 service.Get，也不加载全部运行历史。
type NodeRepository interface {
	LoadNodeDraft(context.Context, string, string) (domain.NodeTaskContext, error)
	LoadNodeContext(context.Context, string, string) (domain.NodeTaskContext, error)
	LoadTaskOverview(context.Context, string) (domain.NodeTaskOverview, error)
	CommitNodeDrafts(context.Context, string, []domain.NodeDraftPatch, []domain.EdgeDTO, string) (domain.NodeTaskContext, error)
	PendingNodeSubmission(context.Context, string, string) (domain.NodeSubmissionRecord, error)
	LoadNodeSubmission(context.Context, string, string) (domain.NodeSubmissionRecord, error)
	StoreNodeSubmission(context.Context, string, domain.NodeSubmissionRecord) error
	StoreIndependentRun(context.Context, string, domain.RunDTO) error
	LoadIndependentRun(context.Context, string, string) (domain.RunDTO, error)
	ListIndependentRuns(context.Context, string) ([]domain.RunDTO, error)
	AppendNodeResult(context.Context, string, string, domain.NodeResultDTO, ...string) (domain.NodeDTO, error)
}

type nodeGraphIndex struct {
	resultOwners    map[string]string
	file            WorkflowFile
	nodes           map[string]domain.NodeDTO
	incoming        map[string][]domain.EdgeDTO
	positions       map[string]int
	overview        map[string]domain.NodeDTO
	review          []string
	sequence        uint64
	bytes           int64
	stamp           nodeFileStamp
	databaseVersion string
	lastUsed        uint64
	accountedBytes  int64
	protected       map[string]bool
	edgeOverrides   map[string][]domain.EdgeDTO
}

// 与画布输入令牌同语法；按 ID 读取，名称不参与身份判断。
var explicitImageNode = regexp.MustCompile(`\{\{图片[::]\s*([^:：{}]+?)\s*[::]\s*([^{}]+?)\s*\}\}`)

func buildNodeIndex(f WorkflowFile) *nodeGraphIndex {
	idx := &nodeGraphIndex{file: f, nodes: map[string]domain.NodeDTO{}, incoming: map[string][]domain.EdgeDTO{}, positions: map[string]int{}, overview: map[string]domain.NodeDTO{}, sequence: f.NodeDraftSequence, protected: map[string]bool{}, edgeOverrides: map[string][]domain.EdgeDTO{}, resultOwners: map[string]string{}}
	for i, node := range f.Workflow.Nodes {
		idx.protected[node.ID] = node.TaskRevision != ""
		for _, result := range node.ResultHistory {
			if _, exists := idx.resultOwners[result.ID]; !exists {
				idx.resultOwners[result.ID] = node.ID
			}
		}
		idx.nodes[node.ID], idx.positions[node.ID] = node, i
		idx.overview[node.ID] = lightTaskNode(node)
		idx.file.Workflow.Nodes[i] = node
	}
	for _, edge := range f.Workflow.Edges {
		if edge.Kind != "version" {
			idx.incoming[edge.To] = append(idx.incoming[edge.To], edge)
		}
	}
	for id, node := range idx.nodes {
		node.TaskRevision = domain.NodeTaskRevision(node, idx.incoming[id]...)
		idx.nodes[id] = node
		idx.overview[id] = lightTaskNode(node)
		if idx.protected[id] {
			idx.file.Workflow.Nodes[idx.positions[id]] = node
		}
	}
	seen := map[string]bool{}
	check := func(batch domain.VideoBatchDTO) {
		for _, item := range batch.Items {
			if item.Status == "review" && !seen[item.NodeID] {
				seen[item.NodeID] = true
				idx.review = append(idx.review, item.NodeID)
			}
		}
	}
	if f.VideoBatch != nil {
		check(f.VideoBatch.Batch)
	}
	for _, batch := range f.VideoBatchHistory {
		check(batch)
	}
	return idx
}

func lightTaskNode(node domain.NodeDTO) domain.NodeDTO {
	node.Instructions, node.Instr, node.Input = "", "", ""
	node.ImageHistory, node.ImageGeneration, node.Image, node.Video = nil, nil, nil, nil
	node.VideoInputOverride, node.ImagePreset = nil, nil
	history := node.ResultHistory
	node.ResultHistory = nil
	if len(history) > 0 {
		last := len(history) - 1
		node.ResultHistory = append(node.ResultHistory, history[last])
		if node.ResultCurrentID != "" && history[last].ID != node.ResultCurrentID {
			for _, result := range history {
				if result.ID == node.ResultCurrentID {
					node.ResultHistory = append(node.ResultHistory, result)
					break
				}
			}
		}
	}
	for i := range node.ResultHistory {
		node.ResultHistory[i].State.InputSnapshot = nil
		node.ResultHistory[i].State.VideoSnapshot = nil
		node.ResultHistory[i].State.Output = ""
	}
	return node
}

func cloneNodeValue[T any](value T) (T, error) {
	var result T
	data, err := json.Marshal(value)
	if err != nil {
		return result, err
	}
	err = json.Unmarshal(data, &result)
	return result, err
}

func (idx *nodeGraphIndex) context(target string) (domain.NodeTaskContext, error) {
	if idx.file.TrashedAt != "" {
		return domain.NodeTaskContext{}, ErrNotFound
	}
	node, ok := idx.nodes[target]
	if !ok {
		return domain.NodeTaskContext{}, domain.ErrNodeNotFound
	}
	result := domain.NodeTaskContext{WorkflowID: idx.file.Workflow.ID, OwnerID: idx.file.OwnerID, Name: idx.file.Workflow.Name, PreviewKind: idx.file.Workflow.PreviewKind, UpdatedAt: idx.file.Workflow.UpdatedAt, Node: node, Nodes: map[string]domain.NodeDTO{}, Edges: []domain.EdgeDTO{}, LastRunID: idx.file.LastRunID, RunIDs: slices.Clone(idx.file.RunIDs), ReviewNodeIDs: slices.Clone(idx.review)}
	if idx.file.VideoBatch != nil {
		batch, err := cloneNodeValue(idx.file.VideoBatch.Batch)
		if err != nil {
			return result, err
		}
		result.Batch = &batch
	}
	inputNodes := map[string]bool{}
	visitModes := map[string]int{}
	consumedNodes := map[string]bool{}
	assetOnlyNodes := map[string]bool{}
	selectedOwners := map[string]map[string]bool{}
	var visit func(string, bool, bool, bool) error
	visit = func(id string, follow bool, passthrough bool, ownerOnly bool) error {
		if !ownerOnly {
			consumedNodes[id] = true
		}
		n, exists := idx.nodes[id]
		if !exists {
			return domain.ErrNodeNotFound
		}
		mode := 1
		if follow || (passthrough && n.IO && n.ResultCurrentID == "" && n.AutoOutputFor == "") {
			mode = 2
		}
		if follow {
			mode = 3
		}
		previous := visitModes[id]
		if previous >= mode {
			return nil
		}
		if len(visitModes) >= 4096 {
			return domain.ErrInvalidGraph
		}
		visitModes[id] = mode
		copy, err := cloneNodeValue(n)
		if err != nil {
			return err
		}
		result.Nodes[id] = copy
		if passthrough && n.AutoOutputFor != "" && n.ResultCurrentID == "" {
			if err := visit(n.AutoOutputFor, false, true, false); err != nil {
				return err
			}
		}
		if owner, ok := idx.resultOwners[n.ResultCurrentID]; ok && owner != id && !assetOnlyNodes[id] {
			if selectedOwners[owner] == nil {
				selectedOwners[owner] = map[string]bool{}
			}
			selectedOwners[owner][n.ResultCurrentID] = true
			if err := visit(owner, false, false, true); err != nil {
				return err
			}
		}
		if follow || (passthrough && n.IO && n.ResultCurrentID == "" && n.AutoOutputFor == "") {
			inputNodes[id] = true
		}
		fields := idx.contextReferenceFields(n, follow, passthrough)
		for _, field := range fields {
			for _, match := range explicitImageNode.FindAllStringSubmatch(field, -1) {
				if err := visit(strings.TrimSpace(match[1]), false, false, false); err != nil {
					return err
				}
			}
		}
		if mode >= 2 && previous < 2 {
			for _, edge := range idx.incoming[id] {
				result.Edges = append(result.Edges, edge)
				if follow && n.VideoInputOverride != nil && idx.nodes[edge.From].Role != "image" && !idx.nodes[edge.From].MediaDisplayOnly {
					assetOnlyNodes[edge.From] = true
				}
				if err := visit(edge.From, false, !(follow && n.VideoInputOverride != nil) && idx.nodes[edge.From].Role != "image" && !idx.nodes[edge.From].MediaDisplayOnly, false); err != nil {
					return err
				}
			}
		}
		return nil
	}
	if err := visit(target, true, true, false); err != nil {
		return domain.NodeTaskContext{}, err
	}
	result.Node = result.Nodes[target]
	// map 的 JSON 编码有稳定键顺序；纳入已选结果的实际状态，而非名称或布局。
	versions := map[string]any{}
	for id, n := range result.Nodes {
		if assetOnlyNodes[id] && !inputNodes[id] {
			versions[id] = struct {
				ID, Role    string
				Media       bool
				Attachments []domain.AttachmentDTO
			}{n.ID, n.Role, n.MediaDisplayOnly, n.Attachments}
			continue
		}
		if !consumedNodes[id] {
			selected := map[string]domain.NodeRunDTO{}
			for _, result := range n.ResultHistory {
				if selectedOwners[id][result.ID] {
					state := result.State
					state.InputSnapshot = nil
					state.VideoSnapshot = nil
					selected[result.ID] = state
				}
			}
			versions[id] = selected
			continue
		}
		if inputNodes[id] {
			versions[id] = struct {
				Revision string
				Result   any
			}{domain.NodeTaskRevision(n, idx.incoming[id]...), idx.selectedState(n)}
		} else {
			versions[id] = struct {
				ID          string
				Role        string
				ResultID    string
				ImageID     string
				Attachments []domain.AttachmentDTO
				Result      any
				Image       any
			}{n.ID, n.Role, n.ResultCurrentID, n.ImageCurrentID, n.Attachments, idx.selectedState(n), selectedImageState(n)}
		}
	}
	hashEdges := append([]domain.EdgeDTO(nil), result.Edges...)
	for i := range hashEdges {
		hashEdges[i].FromSide, hashEdges[i].ToSide = "", ""
	}
	data, err := json.Marshal(struct {
		Nodes map[string]any
		Edges []domain.EdgeDTO
	}{versions, hashEdges})
	if err != nil {
		return domain.NodeTaskContext{}, err
	}
	sum := sha256.Sum256(data)
	result.ContentVersion = hex.EncodeToString(sum[:])
	return result, nil
}

func (idx *nodeGraphIndex) taskOverview() (domain.NodeTaskOverview, error) {
	if idx.file.TrashedAt != "" {
		return domain.NodeTaskOverview{}, ErrNotFound
	}
	result := domain.NodeTaskOverview{WorkflowID: idx.file.Workflow.ID, OwnerID: idx.file.OwnerID, Name: idx.file.Workflow.Name, PreviewKind: idx.file.Workflow.PreviewKind, UpdatedAt: idx.file.Workflow.UpdatedAt, Nodes: idx.overview, LastRunID: idx.file.LastRunID, RunIDs: idx.file.RunIDs, ReviewNodeIDs: idx.review}
	if idx.file.VideoBatch != nil {
		result.Batch = &idx.file.VideoBatch.Batch
	}
	copy, err := cloneNodeValue(result)
	copy.OwnerID = result.OwnerID
	return copy, err
}

func validateNodePatches(idx *nodeGraphIndex, patches []domain.NodeDraftPatch) error {
	if len(patches) == 0 || len(patches) > 256 {
		return domain.ErrNodeConflict
	}
	seen := map[string]bool{}
	for _, patch := range patches {
		if !safeRunID(patch.Node.ID) || seen[patch.Node.ID] {
			return domain.ErrNodeConflict
		}
		seen[patch.Node.ID] = true
		old, exists := idx.nodes[patch.Node.ID]
		if exists && old.TaskRevision != patch.BaseRevision || !exists && patch.BaseRevision != "" {
			return domain.ErrNodeConflict
		}
	}
	return nil
}

func checkStoredNodeVersions(incoming *WorkflowFile, current *nodeGraphIndex) error {
	for id, expected := range incoming.ExpectedImageMergeStates {
		node, exists := current.nodes[id]
		if !exists {
			return domain.ErrNodeConflict
		}
		actual, err := domain.ImageMergeState(node, current.incoming[id]...)
		if err != nil || actual != expected {
			return domain.ErrNodeConflict
		}
	}
	incoming.ExpectedImageMergeStates = nil // 一次性提交条件不能留在节点缓存或后续普通保存中。
	provided := map[string]bool{}
	incomingEdges := map[string][]domain.EdgeDTO{}
	for _, edge := range incoming.Workflow.Edges {
		if edge.Kind != "version" {
			incomingEdges[edge.To] = append(incomingEdges[edge.To], edge)
		}
	}
	for i := range incoming.Workflow.Nodes {
		n := &incoming.Workflow.Nodes[i]
		provided[n.ID] = true
		old, exists := current.nodes[n.ID]
		if !exists {
			n.TaskRevision = ""
			continue
		}
		version := n.TaskRevision
		if v, ok := incoming.ExpectedNodeVersions[n.ID]; ok {
			version = v
		}
		if current.protected[n.ID] && old.TaskRevision != domain.NodeTaskRevision(*n, incomingEdges[n.ID]...) && version != old.TaskRevision {
			return domain.ErrNodeConflict
		}
		// 服务端从当前定义派生的新结果保留其身份；旧客户端相同内容仍可保存布局。
		if current.protected[n.ID] {
			n.TaskRevision = domain.NodeTaskRevision(*n, incomingEdges[n.ID]...)
		} else {
			n.TaskRevision = ""
		}
	}
	for id, old := range current.nodes {
		if !provided[id] && current.protected[id] && incoming.ExpectedNodeVersions[id] != old.TaskRevision {
			return domain.ErrNodeConflict
		}
	}
	incoming.NodeDraftSequence = current.sequence
	return nil
}

func nodeSubmissionIdentity(old, next domain.NodeSubmissionRecord) error {
	if old.DispatchIntent && !next.DispatchIntent {
		return domain.ErrNodeSubmissionConflict
	}
	if old.Kind != next.Kind || old.SubmissionID != next.SubmissionID || old.NodeID != next.NodeID || old.PayloadHash != next.PayloadHash || old.RunID != "" && old.RunID != next.RunID {
		return domain.ErrNodeSubmissionConflict
	}
	if old.Phase == "accepted" && next.Phase != "accepted" || old.Phase == "failed" && next.Phase != "failed" {
		return domain.ErrNodeSubmissionConflict
	}
	return nil
}

func validateSubmission(record domain.NodeSubmissionRecord) error {
	if !safeRunID(record.SubmissionID) || !safeRunID(record.NodeID) || record.PayloadHash == "" || !slices.Contains([]string{"pending", "accepted", "failed", "unknown"}, record.Phase) {
		return domain.ErrNodeSubmissionConflict
	}
	return nil
}

func validateIndependentRun(run domain.RunDTO) error {
	if !safeRunID(run.ID) || !safeRunID(run.VideoNodeID) || len(run.States) != 1 {
		return fmt.Errorf("store independent run: %w", domain.ErrInvalidRunScope)
	}
	if _, ok := run.States[run.VideoNodeID]; !ok {
		return domain.ErrInvalidRunScope
	}
	return nil
}

func selectedNodeState(node domain.NodeDTO) any {
	for i := len(node.ResultHistory) - 1; i >= 0; i-- {
		result := node.ResultHistory[i]
		if (node.ResultCurrentID == "" || node.ResultCurrentID == result.ID) && result.State.Status == "done" {
			state := result.State
			state.InputSnapshot = nil
			state.VideoSnapshot = nil
			return state
		}
	}
	return nil
}

func selectedImageState(node domain.NodeDTO) any {
	for _, image := range node.ImageHistory {
		if node.ImageCurrentID == "" || node.ImageCurrentID == image.ID {
			return image.Attachment
		}
	}
	return nil
}

// 已经受保护的相同草稿无需重复写入；新独立入口首次必须登记目标保护。
func sameNodeDrafts(idx *nodeGraphIndex, patches []domain.NodeDraftPatch, edges []domain.EdgeDTO, target string) bool {
	if !idx.protected[target] {
		return false
	}
	for _, patch := range patches {
		old, exists := idx.nodes[patch.Node.ID]
		if !exists {
			return false
		}
		// 命名不推进内容版本，但新任务仍须采用本次提交的标题与命名来源。
		if patch.Node.Title != old.Title || patch.Node.TitleSource != old.TitleSource {
			return false
		}
		incoming := idx.incoming[patch.Node.ID]
		candidate := edges
		if patch.ReplaceIncoming {
			candidate = patch.Incoming
		}
		if patch.Node.ID == target || patch.ReplaceIncoming {
			incoming = make([]domain.EdgeDTO, 0, len(candidate))
			for _, edge := range candidate {
				if edge.To == patch.Node.ID && edge.Kind != "version" {
					incoming = append(incoming, edge)
				}
			}
		}
		if domain.NodeTaskRevision(patch.Node, incoming...) != old.TaskRevision {
			return false
		}
	}
	return true
}

func (idx *nodeGraphIndex) draftContext(target string) (domain.NodeTaskContext, error) {
	if idx.file.TrashedAt != "" {
		return domain.NodeTaskContext{}, ErrNotFound
	}
	result := domain.NodeTaskContext{WorkflowID: idx.file.Workflow.ID, OwnerID: idx.file.OwnerID, Name: idx.file.Workflow.Name, PreviewKind: idx.file.Workflow.PreviewKind, UpdatedAt: idx.file.Workflow.UpdatedAt, Nodes: map[string]domain.NodeDTO{}, Edges: append([]domain.EdgeDTO(nil), idx.incoming[target]...), LastRunID: idx.file.LastRunID, RunIDs: append([]string(nil), idx.file.RunIDs...), ReviewNodeIDs: append([]string(nil), idx.review...)}
	if idx.file.VideoBatch != nil {
		batch, err := cloneNodeValue(idx.file.VideoBatch.Batch)
		if err != nil {
			return result, err
		}
		result.Batch = &batch
	}
	node, ok := idx.nodes[target]
	if !ok {
		return result, domain.ErrNodeNotFound
	}
	copy, err := cloneNodeValue(node)
	if err != nil {
		return result, err
	}
	result.Node = copy
	result.Nodes[target] = copy
	result.ContentVersion = node.TaskRevision
	return result, nil
}

func (idx *nodeGraphIndex) selectedState(node domain.NodeDTO) any {
	if node.ResultCurrentID != "" {
		if owner, exists := idx.resultOwners[node.ResultCurrentID]; exists {
			for _, result := range idx.nodes[owner].ResultHistory {
				if result.ID == node.ResultCurrentID && result.State.Status == "done" {
					state := result.State
					state.InputSnapshot = nil
					state.VideoSnapshot = nil
					return state
				}
			}
		}
	}
	return selectedNodeState(node)
}

func (idx *nodeGraphIndex) textIncoming(id string) bool {
	for _, edge := range idx.incoming[id] {
		source := idx.nodes[edge.From]
		if source.Role != "image" && !source.MediaDisplayOnly {
			return true
		}
	}
	return false
}

func (idx *nodeGraphIndex) contextReferenceFields(node domain.NodeDTO, target, passthrough bool) []string {
	if target {
		body := node.Input
		if node.VideoInputOverride != nil {
			body = *node.VideoInputOverride
		} else if idx.textIncoming(node.ID) {
			body = ""
		}
		return []string{node.Instructions, node.Instr, body}
	}
	if !passthrough {
		return nil
	}
	if node.ResultCurrentID != "" || !node.IO {
		if state, ok := idx.selectedState(node).(domain.NodeRunDTO); ok {
			return []string{state.Output}
		}
	}
	if node.IO && node.ResultCurrentID == "" && node.AutoOutputFor == "" && !idx.textIncoming(node.ID) {
		if strings.TrimSpace(node.Input) != "" {
			return []string{node.Input}
		}
		return []string{node.Instr}
	}
	return nil
}
