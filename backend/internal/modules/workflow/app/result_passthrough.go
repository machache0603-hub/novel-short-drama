package app

import "strings"

// A completed pass-through block contains no model work. Reassemble its text when
// an upstream selected result has changed, so reusing it cannot deliver old text.
func refreshSelectedPassthrough(nodes map[string]NodeDTO, edges []EdgeDTO, states map[string]NodeRunDTO) {
	upstream := map[string][]string{}
	for _, e := range edges {
		if e.Kind != "version" {
			upstream[e.To] = append(upstream[e.To], e.From)
		}
	}
	visited, changed := map[string]bool{}, map[string]bool{}
	var visit func(string) bool
	visit = func(id string) bool {
		if visited[id] {
			return changed[id]
		}
		visited[id] = true
		n, exists := nodes[id]
		st, retained := states[id]
		if !exists || !retained || st.Status != "done" {
			return false
		}
		if n.AutoOutputFor != "" {
			dirty := visit(n.AutoOutputFor)
			source, ok := states[n.AutoOutputFor]
			if ok && source.Status == "done" && !source.OutputTruncated {
				states[id] = source
				changed[id] = dirty
				return dirty
			}
		}
		if n.ResultCurrentID != "" {
			changed[id] = true
			return true
		}
		if n.Role != "input" && n.Role != "output" {
			return false
		}
		parts, seen, dirty := []string{}, map[string]bool{}, false
		for _, source := range upstream[id] {
			if seen[source] {
				continue
			}
			seen[source] = true
			if nodes[source].Role == "image" || nodes[source].MediaDisplayOnly {
				continue
			}
			dirty = visit(source) || dirty
			state, ok := states[source]
			if !ok || state.Status != "done" || state.OutputTruncated {
				return false
			}
			if state.Output != "" {
				parts = append(parts, state.Output)
			}
		}
		if dirty {
			st.Output = strings.Join(parts, "\n\n")
			states[id] = st
			changed[id] = true
		}
		return dirty
	}
	for id := range nodes {
		visit(id)
	}
}
