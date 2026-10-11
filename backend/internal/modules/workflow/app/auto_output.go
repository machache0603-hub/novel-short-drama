package app

import (
	"fmt"
	"strings"
)

const (
	autoOutputOffsetX = 320
	autoOutputGapY    = 180
)

// isTextTaskNode reports whether a node invokes the text task implementation.
// Input/output passthrough nodes and media tasks already have their own output
// presentation, so an automatic text sink must not be added for them.
func isTextTaskNode(node NodeDTO) bool {
	if node.IO || node.MediaDisplayOnly || node.ImageDisplayOnly {
		return false
	}
	switch node.Role {
	case roleImage, roleVideo, "input", "output":
		return false
	default:
		return true
	}
}

func isOutputNode(node NodeDTO) bool {
	return node.Role == "output" || node.Icon == "output" || node.AutoOutputFor != ""
}

// normalizeAutoOutputNodes keeps existing IDs, connections and custom names.
func normalizeAutoOutputNodes(wf *WorkflowDTO) bool {
	changed := false
	for i := range wf.Nodes {
		n := &wf.Nodes[i]
		if n.AutoOutputFor == "" {
			continue
		}
		if n.Role != "input" || n.Icon != "input" || !n.IO {
			n.Role, n.Icon, n.IO = "input", "input", true
			changed = true
		}
		if n.Title == "输出："+strings.TrimSpace(nodeTitle(wf.Nodes, n.AutoOutputFor)) {
			n.Title = "输入：" + strings.TrimSpace(nodeTitle(wf.Nodes, n.AutoOutputFor))
			changed = true
		}
	}
	return changed
}

// pruneRedundantAutoOutputs removes only generated sinks that became
// redundant after a text task was turned into a media-producing branch.
func pruneRedundantAutoOutputs(wf *WorkflowDTO) bool {
	byID := make(map[string]NodeDTO, len(wf.Nodes))
	for _, node := range wf.Nodes {
		byID[node.ID] = node
	}
	mediaConsumer := map[string]bool{}
	for _, edge := range wf.Edges {
		if edge.Kind == "version" {
			continue
		}
		if target, ok := byID[edge.To]; ok && (target.Role == roleImage || target.Role == roleVideo) {
			mediaConsumer[edge.From] = true
		}
	}
	removed := map[string]bool{}
	for _, node := range wf.Nodes {
		source, ok := byID[node.AutoOutputFor]
		if node.AutoOutputFor != "" && ok && (canvasRequestOf(source) != "" || mediaConsumer[source.ID]) {
			removed[node.ID] = true
		}
	}
	if len(removed) == 0 {
		return false
	}
	keptNodes := make([]NodeDTO, 0, len(wf.Nodes)-len(removed))
	for _, node := range wf.Nodes {
		if !removed[node.ID] {
			keptNodes = append(keptNodes, node)
		}
	}
	keptEdges := make([]EdgeDTO, 0, len(wf.Edges))
	for _, edge := range wf.Edges {
		if !removed[edge.From] && !removed[edge.To] {
			keptEdges = append(keptEdges, edge)
		}
	}
	wf.Nodes, wf.Edges = keptNodes, keptEdges
	return true
}

// ensureTextOutputNodes adds one persistent input sink for every text task
// that does not already feed an output block. The sink is deliberately a
// normal input task and a normal data edge, so it participates in dependency
// scheduling, run history, and the existing canvas rendering without a
// second output mechanism.
func ensureTextOutputNodes(wf *WorkflowDTO) bool {
	if len(wf.Nodes) == 0 {
		return false
	}

	changed := normalizeAutoOutputNodes(wf)
	changed = pruneRedundantAutoOutputs(wf) || changed
	nodeByID := make(map[string]NodeDTO, len(wf.Nodes))
	for _, node := range wf.Nodes {
		nodeByID[node.ID] = node
	}
	connectedOutput := make(map[string]bool)
	mediaConsumer := make(map[string]bool)
	for _, edge := range wf.Edges {
		if edge.Kind == "version" {
			continue
		}
		target, ok := nodeByID[edge.To]
		if ok && isOutputNode(target) {
			connectedOutput[edge.From] = true
		}
		if ok && (target.Role == roleImage || target.Role == roleVideo) {
			mediaConsumer[edge.From] = true
		}
	}

	for _, source := range append([]NodeDTO(nil), wf.Nodes...) {
		// A block that explicitly asks the canvas to create media, or already
		// feeds a media task, has a useful downstream result. A second passive
		// text sink only duplicates that branch and makes the canvas confusing.
		if !isTextTaskNode(source) || connectedOutput[source.ID] || mediaConsumer[source.ID] || canvasRequestOf(source) != "" {
			continue
		}

		id := "out_" + randHex(6)
		for {
			if _, exists := nodeByID[id]; !exists {
				break
			}
			id = "out_" + randHex(6)
		}
		x := source.X + autoOutputOffsetX
		y := source.Y
		for outputPositionTaken(wf.Nodes, x, y) {
			y += autoOutputGapY
		}

		sink := NodeDTO{
			AutoOutputFor: source.ID,
			ID:            id,
			Title:         fmt.Sprintf("输入：%s", strings.TrimSpace(source.Title)),
			Icon:          "input",
			IO:            true,
			X:             x,
			Y:             y,
			Role:          "input",
		}
		wf.Nodes = append(wf.Nodes, sink)
		wf.Edges = append(wf.Edges, EdgeDTO{
			From:     source.ID,
			To:       sink.ID,
			FromPort: "output",
			ToPort:   "input",
			FromSide: "right",
			ToSide:   "left",
		})
		nodeByID[sink.ID] = sink
		connectedOutput[source.ID] = true
		changed = true
	}
	return changed
}

func outputPositionTaken(nodes []NodeDTO, x, y float64) bool {
	for _, node := range nodes {
		if absFloat(node.X-x) < 240 && absFloat(node.Y-y) < 140 {
			return true
		}
	}
	return false
}

func absFloat(value float64) float64 {
	if value < 0 {
		return -value
	}
	return value
}
