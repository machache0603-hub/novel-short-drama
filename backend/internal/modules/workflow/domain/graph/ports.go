package graph

import (
	"backend/internal/modules/workflow/domain"

	"strings"
	"unicode"
	"unicode/utf8"
)

const maxNodePorts = 8

func EffectivePorts(ports []domain.PortDTO, input bool) []domain.PortDTO {
	if ports != nil {
		return ports
	}
	if input {
		return []domain.PortDTO{{ID: "input", Name: "输入"}}
	}
	return []domain.PortDTO{{ID: "output", Name: "输出"}}
}

func ValidPorts(ports []domain.PortDTO) bool {
	if len(ports) > maxNodePorts {
		return false
	}
	seen := make(map[string]bool, len(ports))
	for _, port := range ports {
		switch port.Side {
		case "", "left", "right", "top", "bottom":
		default:
			return false
		}
		if len(port.ID) == 0 || len(port.ID) > 64 || seen[port.ID] {
			return false
		}
		for _, c := range port.ID {
			if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
				return false
			}
		}
		if strings.TrimSpace(port.Name) == "" || utf8.RuneCountInString(port.Name) > 40 {
			return false
		}
		for _, c := range port.Name {
			if unicode.IsControl(c) {
				return false
			}
		}
		seen[port.ID] = true
	}
	return true
}

func ResolvedPortID(ports []domain.PortDTO, id string) string {
	if id == "" && len(ports) > 0 {
		return ports[0].ID
	}
	for _, port := range ports {
		if port.ID == id {
			return id
		}
	}
	return ""
}

// 只允许输出接输入；同一对任务可有多条不同接口的连线。
func ValidatePortEdges(nodes []domain.NodeDTO, edges []domain.EdgeDTO) error {
	byID := make(map[string]domain.NodeDTO, len(nodes))
	for _, node := range nodes {
		if !ValidPorts(node.Inputs) || !ValidPorts(node.Outputs) {
			return domain.ErrInvalidPorts
		}
		byID[node.ID] = node
	}
	seen := make(map[[4]string]bool, len(edges))
	for _, edge := range edges {
		if (edge.FromSide != "" && edge.FromSide != "left" && edge.FromSide != "right") || (edge.ToSide != "" && edge.ToSide != "left" && edge.ToSide != "right") {
			return domain.ErrInvalidPorts
		}
		from, fromOK := byID[edge.From]
		to, toOK := byID[edge.To]
		if !fromOK || !toOK {
			return domain.ErrInvalidGraph
		}
		if edge.Kind != "" && (edge.Kind != "version" || from.Role != domain.RoleVideo || to.Role != domain.RoleVideo) {
			return domain.ErrInvalidGraph
		}
		output := ResolvedPortID(EffectivePorts(from.Outputs, false), edge.FromPort)
		input := ResolvedPortID(EffectivePorts(to.Inputs, true), edge.ToPort)
		if output == "" || input == "" {
			return domain.ErrInvalidPorts
		}
		key := [4]string{edge.From, output, edge.To, input}
		if seen[key] {
			return domain.ErrInvalidGraph
		}
		seen[key] = true
	}
	return nil
}
