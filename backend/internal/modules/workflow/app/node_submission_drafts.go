package app

import (
	"context"
	"errors"
	"regexp"
	"strings"

	"backend/internal/modules/workflow/domain"
)

var nodeDraftReference = regexp.MustCompile(`\{\{图片[:：]\s*([^:：{}]+)[:：][^{}]*\}\}`)

// 服务端结果、生成状态及自动节点身份不来自客户端；只合并已有草稿的可写字段。
func nodeWritableDraft(incoming, stored NodeDTO) NodeDTO {
	incoming.ResultHistory = stored.ResultHistory
	incoming.ImageHistory = stored.ImageHistory
	incoming.ImageGeneration = stored.ImageGeneration
	incoming.ImagePreset = stored.ImagePreset
	incoming.AutoOutputFor = stored.AutoOutputFor
	incoming.CanvasActionFor = stored.CanvasActionFor
	incoming.TaskRevision = stored.TaskRevision
	return incoming
}

func (s *service) nodeSubmissionDrafts(ctx context.Context, repo nodeSubmissionRepository, workflowID, nodeID string, req domain.NodeVideoSubmissionRequest) ([]domain.NodeDraftPatch, error) {
	values := append([]domain.NodeVideoInputDraft{{Node: req.Node, BaseRevision: req.BaseRevision, Incoming: &req.Edges}}, req.Inputs...)
	nodes := map[string]NodeDTO{}
	available := map[string]NodeDTO{}
	incoming := map[string][]EdgeDTO{}
	patches := make([]domain.NodeDraftPatch, 0, len(values))
	for _, value := range values {
		id := value.Node.ID
		if id == "" || len(id) > 128 || strings.ContainsAny(id, "/\\\x00") {
			return nil, domain.ErrInvalidNodeSubmission
		}
		if _, duplicate := nodes[id]; duplicate {
			return nil, domain.ErrInvalidNodeSubmission
		}
		original, err := repo.LoadNodeDraft(ctx, workflowID, id)
		if err != nil && !errors.Is(err, domain.ErrNodeNotFound) {
			return nil, err
		}
		if errors.Is(err, domain.ErrNodeNotFound) && value.BaseRevision != "" {
			return nil, domain.ErrNodeConflict
		}
		if original.PreviewKind != "" {
			return nil, ErrWorkflowPreview
		}
		if id == nodeID && original.Node.ImageGeneration != nil && original.Node.ImageGeneration.Status == "running" {
			return nil, domain.ErrNodeSubmissionBusy
		}
		if id == nodeID && req.Edges == nil {
			// 省略入边表示沿用已保存输入，显式空数组才表示断开。
			value.Incoming = &original.Edges
		}
		if err == nil && (value.BaseRevision == "" || value.BaseRevision != original.Node.TaskRevision) {
			return nil, domain.ErrNodeConflict
		}
		for sourceID, n := range original.Nodes {
			available[sourceID] = n
		}
		for _, edge := range original.Edges {
			incoming[edge.To] = appendUniqueNodeInput(incoming[edge.To], edge)
		}
		draft := nodeWritableDraft(value.Node, original.Node)
		if !validPorts(draft.Inputs) || !validPorts(draft.Outputs) {
			return nil, ErrInvalidPorts
		}
		nodes[id], available[id] = draft, draft
		patch := domain.NodeDraftPatch{Node: draft, BaseRevision: value.BaseRevision}
		if value.Incoming != nil {
			if len(*value.Incoming) > 2048 {
				return nil, domain.ErrInvalidNodeSubmission
			}
			patch.ReplaceIncoming, patch.Incoming = true, *value.Incoming
			incoming[id] = *value.Incoming
			for _, edge := range *value.Incoming {
				if edge.To != id || edge.From == "" || edge.From == id || edge.Kind == "version" {
					return nil, domain.ErrInvalidNodeSubmission
				}
			}
		}
		patches = append(patches, patch)
	}
	// 检查输入闭包，避免借当前任务提交修改不相干节点。
	reachable, visiting, materials := map[string]bool{}, map[string]bool{}, map[string]bool{}
	var visit func(string, int) error
	visit = func(id string, depth int) error {
		if depth > 256 || visiting[id] {
			return ErrInvalidGraph
		}
		if reachable[id] {
			return nil
		}
		n, found := available[id]
		if !found {
			if len(available) >= 256 {
				return domain.ErrInvalidNodeSubmission
			}
			stored, err := repo.LoadNodeDraft(ctx, workflowID, id)
			if err != nil {
				return err
			}
			n, available[id] = stored.Node, stored.Node
			incoming[id] = stored.Edges
		}
		visiting[id] = true
		defer delete(visiting, id)
		followIncoming := id == nodeID || n.IO && n.ResultCurrentID == "" && n.AutoOutputFor == ""
		for _, edge := range incoming[id] {
			if !followIncoming {
				break
			}
			if edge.Kind == "version" {
				continue
			}
			if source, exists := available[edge.From]; exists {
				if id == nodeID && (source.Role == roleImage || source.MediaDisplayOnly) {
					materials[edge.From] = true
				}
				if err := validatePortEdges([]NodeDTO{source, n}, []EdgeDTO{edge}); err != nil {
					return err
				}
				if id == nodeID && n.VideoInputOverride != nil && source.Role != roleImage && !source.MediaDisplayOnly {
					reachable[edge.From] = true
					continue
				}
			}
			if err := visit(edge.From, depth+1); err != nil {
				return err
			}
		}
		if n.AutoOutputFor != "" && n.ResultCurrentID == "" {
			if err := visit(n.AutoOutputFor, depth+1); err != nil {
				return err
			}
		}
		fields := ""
		if id == nodeID {
			body := n.Input
			if n.VideoInputOverride != nil {
				body = *n.VideoInputOverride
			} else {
				for _, edge := range incoming[id] {
					source := available[edge.From]
					if source.Role != roleImage && !source.MediaDisplayOnly {
						body = ""
						break
					}
				}
			}
			fields = n.Instructions + "\n" + n.Instr + "\n" + body
		} else {
			// 上游的生成正文才是本次输入，其下一轮提示词不参与检查。
			candidates := make([]NodeDTO, 0, len(available))
			for _, value := range available {
				candidates = append(candidates, value)
			}
			if state, selected := selectedNodeResult(n, candidates); selected {
				fields = state.Output
			} else if len(n.ResultHistory) > 0 {
				fields = n.ResultHistory[len(n.ResultHistory)-1].State.Output
			} else if n.IO && len(incoming[id]) == 0 {
				fields = standaloneInput(n)
			}
		}
		for _, match := range nodeDraftReference.FindAllStringSubmatch(fields, -1) {
			materials[strings.TrimSpace(match[1])] = true
			if err := visit(strings.TrimSpace(match[1]), depth+1); err != nil {
				return err
			}
		}
		// 采用其他块的结果时，该结果所属节点也属于只读输入闭包。
		if n.ResultCurrentID != "" {
			for sourceID, source := range available {
				for _, result := range source.ResultHistory {
					if result.ID == n.ResultCurrentID && sourceID != id && !reachable[sourceID] {
						reachable[sourceID] = true
					}
				}
			}
		}
		reachable[id] = true
		return nil
	}
	if err := visit(nodeID, 0); err != nil {
		return nil, err
	}
	for id := range nodes {
		if !reachable[id] {
			return nil, domain.ErrInvalidNodeSubmission
		}
	}
	for i := range patches {
		draft := patches[i].Node
		if !materials[draft.ID] {
			continue
		}
		// 新图只登记单份上传元数据，旧图严格按服务器所选历史投影附件。
		// 结果所属节点的其他草稿不参与媒体校验，也不在锁内读原图。
		if draft.Role == roleImage && len(draft.ImageHistory) == 0 && draft.ImageCurrentID != "" && len(draft.Attachments) == 1 && draft.Attachments[0].Kind == "img" && draft.Attachments[0].AssetID != "" {
			draft.ImageHistory = []ImageVersionDTO{{ID: draft.ImageCurrentID, Attachment: draft.Attachments[0], Source: "upload", CreatedAt: nowStr()}}
		}
		if draft.Role == roleImage || draft.MediaDisplayOnly {
			one := []NodeDTO{draft}
			if err := normalizeImageNodes(one); err != nil {
				return nil, err
			}
			patches[i].Node = one[0]
		}
	}
	return patches, nil
}

func appendUniqueNodeInput(edges []EdgeDTO, edge EdgeDTO) []EdgeDTO {
	for _, old := range edges {
		if old == edge {
			return edges
		}
	}
	return append(edges, edge)
}
