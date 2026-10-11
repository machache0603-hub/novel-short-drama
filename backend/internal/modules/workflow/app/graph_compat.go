package app

import "backend/internal/modules/workflow/domain/graph"

// Compatibility shims keep the application service readable while the feature
// packages are migrated behind explicit domain APIs.
func validateGroups(groups []GroupDTO, nodes []NodeDTO) error {
	return graph.ValidateGroups(groups, nodes)
}
func retainGroups(groups []GroupDTO, nodes []NodeDTO) []GroupDTO {
	return graph.RetainGroups(groups, nodes)
}
func effectivePorts(ports []PortDTO, input bool) []PortDTO {
	return graph.EffectivePorts(ports, input)
}
func validPorts(ports []PortDTO) bool                  { return graph.ValidPorts(ports) }
func resolvedPortID(ports []PortDTO, id string) string { return graph.ResolvedPortID(ports, id) }
func validatePortEdges(nodes []NodeDTO, edges []EdgeDTO) error {
	return graph.ValidatePortEdges(nodes, edges)
}
func archiveNodeResults(wf *WorkflowDTO, runs []RunDTO) bool {
	return graph.ArchiveNodeResults(wf, runs)
}
func preserveNodeResults(incoming, stored []NodeDTO) {
	graph.PreserveNodeResults(incoming, stored)
}
func selectedNodeResult(node NodeDTO, nodes []NodeDTO) (NodeRunDTO, bool) {
	return graph.SelectedNodeResult(node, nodes)
}
func resolveImagePrompt(prompt string, refs []AttachmentDTO, wf WorkflowDTO, nodeID string) (string, error) {
	return graph.ResolveImagePrompt(prompt, refs, wf, nodeID)
}
