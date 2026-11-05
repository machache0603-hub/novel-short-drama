package app

import (
	"fmt"
	"strings"
)

// retainedRunStates 划定本次执行边界，其余节点只保留历史状态。
// 只要求真正被消费的边界上游已完成；下游及独立分支不构成历史前置条件。
func retainedRunStates(f workflowFile, from, mode string) (map[string]NodeRunDTO, error) {
	retained := map[string]NodeRunDTO{}
	if strings.TrimSpace(from) == "" || (mode != "" && mode != "single" && mode != "downstream") {
		return nil, ErrInvalidRunScope
	}
	nodes := make(map[string]NodeDTO, len(f.Workflow.Nodes))
	for _, node := range f.Workflow.Nodes {
		nodes[node.ID] = node
	}
	if _, ok := nodes[from]; !ok {
		return nil, ErrNodeNotFound
	}
	execute := map[string]bool{from: true}
	if mode != runModeSingle {
		next := make(map[string][]string, len(nodes))
		for _, edge := range f.Workflow.Edges {
			if edge.Kind == "version" {
				continue
			}
			next[edge.From] = append(next[edge.From], edge.To)
		}
		queue := []string{from}
		for head := 0; head < len(queue); head++ {
			for _, id := range next[queue[head]] {
				if !execute[id] {
					execute[id] = true
					queue = append(queue, id)
				}
			}
		}
	}
	for _, node := range f.Workflow.Nodes {
		if execute[node.ID] {
			continue
		}
		state := NodeRunDTO{Status: "idle"}
		if f.LastRun != nil {
			previous := f.LastRun.States[node.ID]
			if previous.Status == "done" || previous.Status == "failed" {
				state = previous
			}
		}
		if selected, ok := selectedNodeResult(node, f.Workflow.Nodes); ok {
			state = selected
		}
		// 历史 queued/running 也归为未运行，避免跳过的节点一直显示生成中。
		if node.Role == roleImage && len(node.Attachments) == 1 && node.Attachments[0].Kind == "img" {
			state = NodeRunDTO{Status: "done", Output: "【图片】" + node.Attachments[0].Name}
		}
		if node.MediaDisplayOnly && len(node.Attachments) == 1 {
			state = NodeRunDTO{Status: "done", Output: "【素材】" + node.Attachments[0].Name}
		}
		retained[node.ID] = state
	}
	for _, node := range f.Workflow.Nodes {
		if !execute[node.ID] && node.AutoOutputFor != "" {
			if source, ok := retained[node.AutoOutputFor]; ok && source.Status == "done" {
				retained[node.ID] = source
			}
		}
	}
	refreshSelectedPassthrough(nodes, f.Workflow.Edges, retained)

	for _, edge := range f.Workflow.Edges {
		if edge.Kind == "version" {
			continue
		}
		if !execute[edge.To] || execute[edge.From] {
			continue
		}
		state := retained[edge.From]
		if state.Status != "done" || state.OutputTruncated {
			return nil, fmt.Errorf("run node %s requires upstream %s: %w", edge.To, edge.From, ErrNoReusableRun)
		}
	}
	return retained, nil
}
