package app

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"fmt"
	"strings"
	"unicode/utf8"
)

// 历史记录为独立快照；仅当前选中记录投影到附件，公共媒体管线不会消费历史或参考图。
func normalizeImageNodes(nodes []NodeDTO) error {
	for i := range nodes {
		n := &nodes[i]
		if n.Role != roleImage {
			n.ImageCategory = ""
		} else {
			switch n.ImageCategory {
			case "", "character", "scene", "prop", "other":
			default:
				return invalidImageNode(*n, "category_invalid", "normalize")
			}
		}
		if n.ImagePreset != nil {
			if n.Role != roleImage {
				n.ImagePreset = nil
			} else if n.ImagePreset.ID == "" || len(n.ImagePreset.ID) > 120 || strings.TrimSpace(n.ImagePreset.Name) == "" || utf8.RuneCountInString(n.ImagePreset.Name) > 50 || strings.ContainsAny(n.ImagePreset.ID+n.ImagePreset.Name, "\r\n\x00") {
				return invalidImageNode(*n, "preset_invalid", "normalize")
			}
		}
		if n.MediaDisplayOnly {
			if n.Role != "input" || len(n.Attachments) != 1 || n.Attachments[0].AssetID == "" || (n.Attachments[0].Kind != "audio" && n.Attachments[0].Kind != "video") {
				return invalidImageNode(*n, "attachment_invalid", "normalize")
			}
			n.IO = true
			n.Model, n.Input, n.Instr, n.Instructions = "", "", "", ""
		}
		if n.Role != roleImage {
			continue
		}
		if len(n.ImageHistory) == 0 {
			if len(n.Attachments) > 1 || (len(n.Attachments) == 1 && (n.Attachments[0].Kind != "img" || n.Attachments[0].AssetID == "")) || n.ImageCurrentID != "" {
				if n.ImageCurrentID != "" {
					return invalidImageNode(*n, "current_missing", "normalize")
				}
				return invalidImageNode(*n, "attachment_invalid", "normalize")
			}
			continue
		}
		seen := map[string]bool{}
		var selected *ImageVersionDTO
		for j := range n.ImageHistory {
			v := &n.ImageHistory[j]
			if v.ID == "" {
				return invalidImageNode(*n, "history_empty_id", "normalize")
			}
			if seen[v.ID] {
				return invalidImageNode(*n, "history_duplicate_id", "normalize")
			}
			if v.Attachment.Kind != "img" || v.Attachment.AssetID == "" {
				return invalidImageNode(*n, "attachment_invalid", "normalize")
			}
			if v.Source != "upload" && v.Source != "asset" && v.Source != "generated" {
				return invalidImageNode(*n, "history_source_invalid", "normalize")
			}
			seen[v.ID] = true
			if v.ID == n.ImageCurrentID {
				selected = v
			}
		}
		if selected == nil {
			return invalidImageNode(*n, "current_missing", "normalize")
		}
		n.Attachments = []AttachmentDTO{selected.Attachment}
	}
	return nil
}

// 按已确认的兼容方案，只清理旧多图块和相关连线；资产及其他任务不删除。
func migrateImageNodes(wf *WorkflowDTO) bool {
	removed := map[string]bool{}
	changed := false
	kept := make([]NodeDTO, 0, len(wf.Nodes))
	for _, n := range wf.Nodes {
		if n.Role == roleImage && len(n.ImageHistory) == 0 {
			images := []AttachmentDTO{}
			for _, a := range n.Attachments {
				if a.Kind == "img" {
					images = append(images, a)
				}
			}
			if len(images) > 1 {
				removed[n.ID] = true
				changed = true
				continue
			}
			if len(images) == 1 {
				n.ImageHistory = []ImageVersionDTO{{ID: "legacy-" + images[0].AssetID, Attachment: images[0], Source: "upload", CreatedAt: wf.UpdatedAt}}
				n.ImageCurrentID = n.ImageHistory[0].ID
				n.Attachments = images
				n.Model = ""
				changed = true
			}
		}
		kept = append(kept, n)
	}
	if !changed {
		return false
	}
	wf.Nodes = kept
	edges := make([]EdgeDTO, 0, len(wf.Edges))
	for _, e := range wf.Edges {
		if !removed[e.From] && !removed[e.To] {
			edges = append(edges, e)
		}
	}
	wf.Edges = edges
	wf.Groups = retainGroups(wf.Groups, kept)
	return true
}

func (s *service) validateImageRun(ctx context.Context, wf WorkflowDTO, retained map[string]NodeRunDTO) error {
	needed := map[string]bool{}
	for _, n := range wf.Nodes {
		if _, skip := retained[n.ID]; !skip {
			needed[n.ID] = true
		}
	}
	for _, e := range wf.Edges {
		if e.Kind != "version" {
			if _, skip := retained[e.To]; !skip {
				needed[e.From] = true
			}
		}
	}
	for _, n := range wf.Nodes {
		if n.Role != roleImage || !needed[n.ID] {
			continue
		}
		if len(n.Attachments) != 1 {
			return ErrImageModelUnavailable
		}
		if s.assets == nil {
			return fmt.Errorf("图片资产服务不可用")
		}
		file, err := s.assets.ReadAsset(ctx, n.Attachments[0].AssetID)
		if err != nil {
			return fmt.Errorf("读取图片「%s」失败: %w", n.Title, err)
		}
		if len(file.Data) > 32<<20 {
			return domain.InvalidImage("upstream_too_large")
		}
		if !strings.HasPrefix(file.Mime, "image/") || len(file.Data) == 0 {
			return domain.InvalidImage("attachment_invalid")
		}
	}
	return nil
}

// 兼容旧的资产 ID 引用：连线图片块的历史资产指向当前图；本任务显式附件保持固定引用。
func followImageAssets(node NodeDTO, upstream []string, nodes map[string]NodeDTO) map[string]string {
	aliases := map[string]string{}
	own := map[string]bool{}
	current, ambiguous := map[string]bool{}, map[string]bool{}
	for _, a := range node.Attachments {
		own[a.AssetID] = true
	}
	for _, id := range upstream {
		if source := nodes[id]; source.Role == roleImage && len(source.Attachments) == 1 {
			current[source.Attachments[0].AssetID] = true
		}
	}
	for _, id := range upstream {
		source := nodes[id]
		if source.Role != roleImage || len(source.Attachments) != 1 {
			continue
		}
		for _, version := range source.ImageHistory {
			previous := version.Attachment.AssetID
			if !own[previous] && !current[previous] && !ambiguous[previous] {
				selected := source.Attachments[0].AssetID
				if existing, exists := aliases[previous]; exists && existing != selected {
					delete(aliases, previous)
					ambiguous[previous] = true // 同一旧资产来自多个当前版本时，不认成最后一个来源。
				} else {
					aliases[previous] = selected
				}
			}
		}
	}
	return aliases
}
