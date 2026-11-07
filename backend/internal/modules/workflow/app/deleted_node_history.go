package app

import "encoding/json"

const deletedNodeHistoryLimit = 1000
const deletedNodeHistoryBytes = 16 << 20

// 仅保留服务端生成的历史快照，供同一账号、同一画布撤销删除时恢复。
// 不进入公开画布 DTO，不存运行状态，不信任客户端提交的生成历史。
// 无删除/恢复的普通自动保存复用原切片，避免重复序列化历史正文。
func retainDeletedNodeHistory(history, before, after []NodeDTO) []NodeDTO {
	live := make(map[string]bool, len(after))
	for _, node := range after {
		live[node.ID] = true
	}
	changed := false
	for _, node := range history {
		changed = changed || live[node.ID]
	}
	removed := make([]NodeDTO, 0)
	for _, node := range before {
		if live[node.ID] || (len(node.ImageHistory) == 0 && len(node.ResultHistory) == 0) {
			continue
		}
		changed = true
		removed = append(removed, NodeDTO{ID: node.ID, Role: node.Role, ImageHistory: node.ImageHistory, ResultHistory: node.ResultHistory})
	}
	if !changed {
		return history
	}
	result := make([]NodeDTO, 0, len(history)+len(removed))
	for _, node := range history {
		if !live[node.ID] {
			result = append(result, node)
		}
	}
	result = append(result, removed...)
	if len(result) > deletedNodeHistoryLimit {
		result = result[len(result)-deletedNodeHistoryLimit:]
	}
	sizes := make([]int, 0, len(result))
	total := 2
	bounded := result[:0]
	for _, node := range result {
		data, err := json.Marshal(node)
		if err != nil || len(data)+3 > deletedNodeHistoryBytes {
			continue // 单条过大不挤掉其他仍可恢复的记录。
		}
		bounded = append(bounded, node)
		sizes = append(sizes, len(data)+1)
		total += len(data) + 1
	}
	result = bounded
	for len(result) > 0 && total > deletedNodeHistoryBytes {
		total -= sizes[0]
		sizes, result = sizes[1:], result[1:]
	}
	return result
}
