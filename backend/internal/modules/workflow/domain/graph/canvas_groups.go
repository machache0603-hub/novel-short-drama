package graph

import (
	"backend/internal/modules/workflow/domain"

	"strings"
	"unicode"
	"unicode/utf8"
)

func ValidateGroups(groups []domain.GroupDTO, nodes []domain.NodeDTO) error {
	if len(groups) > 1000 {
		return domain.ErrInvalidGroups
	}
	known := make(map[string]bool, len(nodes))
	for _, node := range nodes {
		known[node.ID] = true
	}
	groupIDs, members := map[string]bool{}, map[string]bool{}
	for _, group := range groups {
		if strings.TrimSpace(group.ID) == "" || len(group.ID) > 128 || groupIDs[group.ID] || strings.TrimSpace(group.Name) == "" || utf8.RuneCountInString(group.Name) > 80 || strings.ContainsFunc(group.Name, unicode.IsControl) || len(group.NodeIDs) == 0 {
			return domain.ErrInvalidGroups
		}
		groupIDs[group.ID] = true
		for _, id := range group.NodeIDs {
			if !known[id] || members[id] {
				return domain.ErrInvalidGroups
			}
			members[id] = true
		}
	}
	return nil
}

// 旧客户端未发送 groups 时保留有效成员；删除节点后清理空组。
func RetainGroups(groups []domain.GroupDTO, nodes []domain.NodeDTO) []domain.GroupDTO {
	known := make(map[string]bool, len(nodes))
	for _, node := range nodes {
		known[node.ID] = true
	}
	result := make([]domain.GroupDTO, 0, len(groups))
	for _, group := range groups {
		ids := make([]string, 0, len(group.NodeIDs))
		for _, id := range group.NodeIDs {
			if known[id] {
				ids = append(ids, id)
			}
		}
		if len(ids) > 0 {
			group.NodeIDs = ids
			result = append(result, group)
		}
	}
	return result
}
