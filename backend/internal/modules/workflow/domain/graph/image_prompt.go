package graph

import (
	"backend/internal/modules/workflow/domain"

	"fmt"
	"regexp"
	"strconv"
	"strings"
)

var imagePromptReference = regexp.MustCompile(`\{\{(图片|参考图|附件)[:：]\s*([^{}]+?)\s*\}\}`)

// Resolve editor tokens to the actual ordered inputs; never pass internal asset IDs upstream.
func ResolveImagePrompt(prompt string, refs []domain.AttachmentDTO, wf domain.WorkflowDTO, nodeID string) (string, error) {
	indexes := map[string]int{}
	for i, ref := range refs {
		indexes[ref.AssetID] = i + 1
	}
	sources := map[string]int{}
	aliases := map[string]int{}
	ambiguous := map[string]bool{}
	for _, edge := range wf.Edges {
		if edge.To != nodeID || edge.Kind == "version" {
			continue
		}
		for _, source := range wf.Nodes {
			if source.ID != edge.From {
				continue
			}
			for _, a := range source.Attachments {
				if a.Kind != "img" {
					continue
				}
				index := indexes[a.AssetID]
				if index == 0 {
					continue
				}
				sources[source.ID] = index
				for _, version := range source.ImageHistory {
					asset := version.Attachment.AssetID
					if indexes[asset] == 0 && !ambiguous[asset] {
						if previous, exists := aliases[asset]; exists && previous != index {
							delete(aliases, asset)
							ambiguous[asset] = true
						} else {
							aliases[asset] = index
						}
					}
				}
				break
			}
		}
	}
	var failure error
	result := imagePromptReference.ReplaceAllStringFunc(prompt, func(token string) string {
		m := imagePromptReference.FindStringSubmatch(token)
		value := strings.TrimSpace(m[2])
		index := 0
		switch m[1] {
		case "参考图":
			index = indexes[value]
			if index == 0 {
				index = aliases[value]
			}
		case "图片":
			parts := strings.FieldsFunc(value, func(r rune) bool { return r == ':' || r == '：' })
			if len(parts) > 1 {
				index = sources[strings.TrimSpace(parts[0])]
			}
		case "附件":
			for i, ref := range refs {
				if ref.Name == value {
					if index != 0 {
						index = 0
						break
					}
					index = i + 1
				}
			}
		}
		if index == 0 {
			failure = domain.InvalidImageConfiguration(fmt.Errorf("提示词中的参考图片已移除或无法确定，请重新选择 @ 引用"))
			return token
		}
		return "第" + strconv.Itoa(index) + "张参考图"
	})
	return result, failure
}
