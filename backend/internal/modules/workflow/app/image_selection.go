package app

// Repair only the unambiguous legacy delivery shape: one generated version,
// no selected attachment, and no active/superseding runtime. Client selections
// still go through strict validation; ambiguous histories are never guessed.
func repairOrphanedImageSelections(nodes []NodeDTO) bool {
	changed := false
	for i, n := range nodes {
		if n.Role != roleImage || n.ImageDisplayOnly || n.ImageGeneration != nil || n.ImageCurrentID != "" || len(n.Attachments) != 0 || len(n.ImageHistory) != 1 {
			continue
		}
		v := n.ImageHistory[0]
		if v.Source != "generated" {
			continue
		}
		n.ImageCurrentID = v.ID
		candidate := []NodeDTO{n}
		if normalizeImageNodes(candidate) != nil {
			continue
		}
		nodes[i] = candidate[0]
		changed = true
	}
	return changed
}
