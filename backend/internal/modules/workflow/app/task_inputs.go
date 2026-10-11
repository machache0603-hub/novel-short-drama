package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

/* ---------- 附件 ---------- */

const (
	maxAttachmentText   = 16000    // 单个文本附件注入上限(字符)
	maxAttachmentImages = 4        // 单节点图片附件上限(张)
	maxAttachmentImgLen = 5 << 20  // 单张图片附件上限(字节)
	maxAttachmentAudios = 2        // 视频生成节点参考音频上限(段)
	maxAttachmentAudLen = 10 << 20 // 单段参考音频上限(字节)
)

// standaloneInput 兼容起始/IO 节点的旧文本字段，合并为唯一输入，不附加描述标签.
// AI 执行路径通过 visibleInput 调用它，以免把旧任务提示词重复发送为正文。
//
// Instructions and Instr are deliberately excluded here. Instructions is a
// hidden task context and Instr is the legacy task prompt; both are passed
// through their dedicated RequestDTO fields. Older IO documents that stored
// content in Instr are normalized by migrateIONodes before execution, while
// AI tasks keep Instr as the provider prompt.
func standaloneInput(n NodeDTO) string {
	parts := []string{}
	seen := map[string]bool{}
	// New documents keep the editable body in Input. If an old IO document only
	// populated Instr, retain that text as its initial body; when Input is
	// present it is authoritative and Instr remains the separate prompt.
	texts := []string{n.Input}
	if strings.TrimSpace(n.Input) == "" {
		texts = []string{n.Instr}
	}
	for _, text := range texts {
		if text != "" && !seen[text] {
			parts = append(parts, text)
			seen[text] = true
		}
	}
	return strings.Join(parts, "\n\n")
}

// visibleInput is the input body that should be sent through the user-input
// channel for a node.  AI nodes keep Instr as their task prompt when Input is
// empty; treating that prompt as body as well would send it twice.  The only
// legacy case where Instr is a body fallback is an IO node, whose historical
// documents stored the pasted source text in Instr (migrateIONodes normally
// normalizes those documents before execution).
func visibleInput(n NodeDTO) string {
	if strings.TrimSpace(n.Input) != "" {
		return n.Input
	}
	if n.IO {
		return standaloneInput(n)
	}
	return ""
}

// connectedInput 按连线顺序原样汇聚直接上游输出；多接口连接同一任务只读取一次。
func connectedInput(upIDs []string, states map[string]*NodeRunDTO) string {
	parts := []string{}
	seen := map[string]bool{}
	for _, id := range upIDs {
		if seen[id] {
			continue
		}
		seen[id] = true
		if st := states[id]; st != nil && st.Output != "" {
			parts = append(parts, st.Output)
		}
	}
	return strings.Join(parts, "\n\n")
}

// joinTaskInput keeps source text byte-for-byte intact while joining an
// automatically supplied upstream body with the current task's own body.
// Empty sides are returned as-is so an empty source does not create a
// surprising pair of blank lines in the provider request.
func joinTaskInput(upstream, local string) string {
	if upstream == "" {
		return local
	}
	if local == "" {
		return upstream
	}
	return upstream + "\n\n" + local
}

func uniqueStrings(values []string) []string {
	seen := make(map[string]bool, len(values))
	out := make([]string, 0, len(values))
	for _, value := range values {
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		out = append(out, value)
	}
	return out
}

// taskRefRe is the persisted representation of a text-task reference.  The
// node id is the stable part of the reference; the title is only a display
// snapshot and may contain either ASCII or Chinese colons.
//
//	{{任务:node-id:任务标题}}
//
// The resolver below deliberately accepts both colon variants because text
// pasted from the editor may use a full-width Chinese colon.
var taskRefRe = regexp.MustCompile(`\{\{任务[:：]\s*([^{}]+?)\s*\}\}`)

type taskReferenceResolution struct {
	Text    string
	IDs     []string
	Found   bool
	Invalid []string
}

// resolveTaskReferences expands explicit @ references to direct text
// upstreams.  A reference is valid only when its node is an actual direct
// text dependency of the current task; this prevents a stale card from
// silently reading an unrelated node.  The title in the token is intentionally
// not used for lookup so renaming a source does not invalidate saved work.
//
// outputs is a snapshot taken while the run lock is held.  Keeping this helper
// pure makes it usable by both the preparation path and focused regression
// tests, and avoids holding the run lock while replacing potentially large
// strings.
func resolveTaskReferences(text string, direct map[string]bool, nodes map[string]NodeDTO, outputs map[string]string) taskReferenceResolution {
	resolution := taskReferenceResolution{Text: text}
	seenIDs := map[string]bool{}
	seenInvalid := map[string]bool{}
	resolution.Text = taskRefRe.ReplaceAllStringFunc(text, func(raw string) string {
		match := taskRefRe.FindStringSubmatch(raw)
		if len(match) < 2 {
			return raw
		}
		body := strings.TrimSpace(match[1])
		parts := strings.SplitN(body, ":", 2)
		if len(parts) != 2 {
			parts = strings.SplitN(body, "：", 2)
		}
		if len(parts) != 2 || strings.TrimSpace(parts[0]) == "" || strings.TrimSpace(parts[1]) == "" {
			resolution.Invalid = appendUnique(resolution.Invalid, raw, seenInvalid)
			return raw
		}
		id := strings.TrimSpace(parts[0])
		source, exists := nodes[id]
		if !exists || !direct[id] || source.Role == roleImage || source.MediaDisplayOnly {
			resolution.Invalid = appendUnique(resolution.Invalid, raw, seenInvalid)
			return raw
		}
		output, available := outputs[id]
		if !available {
			resolution.Invalid = appendUnique(resolution.Invalid, raw, seenInvalid)
			return raw
		}
		resolution.Found = true
		if !seenIDs[id] {
			seenIDs[id] = true
			resolution.IDs = append(resolution.IDs, id)
		}
		return output
	})
	return resolution
}

func appendUnique(values []string, value string, seen map[string]bool) []string {
	if !seen[value] {
		seen[value] = true
		return append(values, value)
	}
	return values
}

type attLog struct{ level, msg string }

// attText 一个已读取的文本附件。
type attText struct{ name, content string }

// attRefRe 匹配提示词/指令/输入中的附件引用写法 {{附件:名称}}(冒号中英文皆可)。
var attRefRe = regexp.MustCompile(`\{\{附件[::]\s*([^{}]+?)\s*\}\}`)

// imgNodeRefRe 匹配对其它节点(通常是上游图片块)图片的引用写法 {{图片:节点ID:名称}}。
var imgNodeRefRe = regexp.MustCompile(`\{\{图片[::]\s*([^:：{}]+?)\s*[::]\s*([^{}]+?)\s*\}\}`)

// resolveNodeImageRefs 把文本中的 {{图片:节点ID:名称}} 解析为图片输入:
// 按节点 ID 找到该节点的同名图片附件,读取内容加入 images,文本处替换为【图片·名称】标记;
// 同一图片被多处引用只读取一次;超出上限或读取失败的引用记日志。texts 就地改写。
func (s *service) resolveNodeImageRefs(ctx context.Context, title string, texts []*string, nodeByID map[string]NodeDTO, have int) (images []imageInput, logs []attLog) {
	seen := map[string]bool{}
	for _, t := range texts {
		if !strings.Contains(*t, "{{图片") {
			continue
		}
		*t = imgNodeRefRe.ReplaceAllStringFunc(*t, func(m string) string {
			sub := imgNodeRefRe.FindStringSubmatch(m)
			nodeID, name := strings.TrimSpace(sub[1]), strings.TrimSpace(sub[2])
			src, ok := nodeByID[nodeID]
			if !ok {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片引用指向的节点不存在,保留原文:%s", title, m)})
				return m
			}
			var ref *AttachmentDTO
			for i := range src.Attachments {
				if src.Attachments[i].Kind == "img" && (src.Role == roleImage || src.Attachments[i].Name == name) {
					ref = &src.Attachments[i]
					break
				}
			}
			if ref == nil {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」在「%s」上找不到图片「%s」,保留原文", title, src.Title, name)})
				return m
			}
			name = ref.Name
			marker := "【图片·" + name + "】"
			if seen[ref.AssetID] {
				return marker
			}
			if s.assets == nil {
				logs = append(logs, attLog{"error", fmt.Sprintf("「%s」图片引用「%s」无法读取:资产模块未接入", title, name)})
				return m
			}
			if have+len(images) >= maxAttachmentImages {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片总数超过 %d 张,引用「%s」已跳过", title, maxAttachmentImages, name)})
				return marker
			}
			file, err := s.assets.ReadAsset(ctx, ref.AssetID)
			if err != nil {
				logs = append(logs, attLog{"error", fmt.Sprintf("「%s」图片引用「%s」读取失败:%v", title, name, err)})
				return m
			}
			if len(file.Data) > maxAttachmentImgLen {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片引用「%s」超过 5MB,已跳过", title, name)})
				return marker
			}
			seen[ref.AssetID] = true
			images = append(images, imageInput{Name: name, Mime: file.Mime, Data: file.Data})
			logs = append(logs, attLog{"info", fmt.Sprintf("「%s」已引用「%s」的图片「%s」", title, src.Title, name)})
			return marker
		})
	}
	return images, logs
}

// charRefRe 匹配角色卡引用写法 {{角色:名字}}(名字也可是别名,冒号中英文皆可)。
var charRefRe = regexp.MustCompile(`\{\{角色[::]\s*([^{}]+?)\s*\}\}`)

// characterBrief 展开一张角色卡为注入文本。
func characterBrief(c CharacterCard) string {
	var b strings.Builder
	fmt.Fprintf(&b, "【角色卡·%s】", c.Name)
	if len(c.Aliases) > 0 {
		fmt.Fprintf(&b, "(别名:%s)", strings.Join(c.Aliases, "、"))
	}
	if c.Description != "" {
		b.WriteString("\n" + c.Description)
	}
	if len(c.Relations) > 0 {
		b.WriteString("\n人物关系:" + strings.Join(c.Relations, ";"))
	}
	return b.String()
}

// resolveCharacterRefs 把文本中的 {{角色:名字}} 替换为【角色·名字】标记,
// 并收集:角色卡摘要文本(拼入任务输入)与主形象图(随请求下发,计入图片上限)。
// 同一角色多处引用只展开一次;找不到的引用保留原文并记日志。texts 就地改写。
func (s *service) resolveCharacterRefs(ctx context.Context, title string, texts []*string, have int) (briefs []string, images []imageInput, logs []attLog) {
	seen := map[string]bool{}
	for _, t := range texts {
		if !strings.Contains(*t, "{{角色") {
			continue
		}
		*t = charRefRe.ReplaceAllStringFunc(*t, func(m string) string {
			name := strings.TrimSpace(charRefRe.FindStringSubmatch(m)[1])
			if s.chars == nil {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」角色引用「%s」不可用:角色卡模块未接入,保留原文", title, name)})
				return m
			}
			card, err := s.chars.CharacterCard(ctx, name)
			if err != nil {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」找不到角色「%s」,保留原文", title, name)})
				return m
			}
			marker := "【角色·" + card.Name + "】"
			if seen[card.Name] {
				return marker
			}
			seen[card.Name] = true
			briefs = append(briefs, characterBrief(card))
			logs = append(logs, attLog{"info", fmt.Sprintf("「%s」已引用角色卡「%s」", title, card.Name)})
			if card.PrimaryAssetID == "" || s.assets == nil {
				return marker
			}
			if have+len(images) >= maxAttachmentImages {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片总数超过 %d 张,角色「%s」主形象已跳过", title, maxAttachmentImages, card.Name)})
				return marker
			}
			file, err := s.assets.ReadAsset(ctx, card.PrimaryAssetID)
			if err != nil {
				logs = append(logs, attLog{"error", fmt.Sprintf("「%s」角色「%s」主形象读取失败:%v", title, card.Name, err)})
				return marker
			}
			if len(file.Data) > maxAttachmentImgLen {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」角色「%s」主形象超过 5MB,已跳过", title, card.Name)})
				return marker
			}
			images = append(images, imageInput{Name: card.Name + "·主形象", Mime: file.Mime, Data: file.Data})
			return marker
		})
	}
	return briefs, images, logs
}

// resolveAttachmentRefs 把文本中的 {{附件:名称}} 替换为对应文本附件的内容,
// 图片附件替换为【图片附件·名称】标记;名称对不上的引用保留原样。
// 被内联过的文本附件名记入 used,调用方据此不再重复注入。
func resolveAttachmentRefs(s string, texts map[string]string, images map[string]bool, used map[string]bool) string {
	if !strings.Contains(s, "{{") {
		return s
	}
	return attRefRe.ReplaceAllStringFunc(s, func(m string) string {
		name := strings.TrimSpace(attRefRe.FindStringSubmatch(m)[1])
		if content, ok := texts[name]; ok {
			used[name] = true
			return content
		}
		if images[name] {
			return "【图片附件·" + name + "】"
		}
		return m
	})
}

// loadAttachments 读取节点附件:文本类内容注入任务输入,图片类交给支持视觉的模型,
// 音频类仅视频生成节点作为参考音频消费,其余类型跳过。
// 附件消费规则由各任务实现声明，公共层只负责读取、限额与引用解析。
// 单个附件读取失败不阻断运行,只记日志。调用方不得持有 r.mu。
func (s *service) loadAttachments(ctx context.Context, n NodeDTO, metadata contract.MetadataDTO) (texts []attText, images []imageInput, audios []audioInput, logs []attLog) {
	if metadata.SkipAttachments {
		return
	}
	for _, att := range n.Attachments {
		name := att.Name
		if s.assets == nil {
			logs = append(logs, attLog{"error", fmt.Sprintf("「%s」附件「%s」无法读取:资产模块未接入", n.Title, name)})
			continue
		}
		file, err := s.assets.ReadAsset(ctx, att.AssetID)
		if err != nil {
			logs = append(logs, attLog{"error", fmt.Sprintf("「%s」附件「%s」读取失败:%v", n.Title, name, err)})
			continue
		}
		if file.Name != "" {
			name = file.Name
		}
		switch {
		case strings.HasPrefix(file.Mime, "image/"):
			if metadata.SkipImages {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」是 IO 节点,图片附件「%s」已跳过", n.Title, name)})
				continue
			}
			if len(images) >= maxAttachmentImages {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片附件超过 %d 张,「%s」已跳过", n.Title, maxAttachmentImages, name)})
				continue
			}
			if len(file.Data) > maxAttachmentImgLen {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」图片附件「%s」超过 5MB,已跳过", n.Title, name)})
				continue
			}
			images = append(images, imageInput{Name: name, Mime: file.Mime, Data: file.Data})
			logs = append(logs, attLog{"info", fmt.Sprintf("「%s」已附上图片「%s」", n.Title, name)})
		case strings.HasPrefix(file.Mime, "audio/"):
			if !metadata.AllowAudio {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」音频附件「%s」仅视频生成任务可用,已跳过", n.Title, name)})
				continue
			}
			if len(audios) >= maxAttachmentAudios {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」参考音频超过 %d 段,「%s」已跳过", n.Title, maxAttachmentAudios, name)})
				continue
			}
			if len(file.Data) > maxAttachmentAudLen {
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」参考音频「%s」超过 10MB,已跳过", n.Title, name)})
				continue
			}
			audios = append(audios, audioInput{name: name, mime: file.Mime, data: file.Data})
			logs = append(logs, attLog{"info", fmt.Sprintf("「%s」已附上参考音频「%s」", n.Title, name)})
		case utf8.Valid(file.Data):
			text := string(file.Data)
			if utf8.RuneCountInString(text) > maxAttachmentText {
				rs := []rune(text)
				text = string(rs[:maxAttachmentText]) + "\n……(附件过长,已截断)"
				logs = append(logs, attLog{"info", fmt.Sprintf("「%s」文本附件「%s」超过 %d 字,已截断", n.Title, name, maxAttachmentText)})
			}
			texts = append(texts, attText{name: name, content: text})
		default:
			logs = append(logs, attLog{"info", fmt.Sprintf("「%s」附件「%s」类型(%s)暂不支持注入,已跳过", n.Title, name, file.Mime)})
		}
	}
	return texts, images, audios, logs
}

// Media connections supply references, not automatically generated prompt text.
func textUpstreamIDs(ids []string, nodes map[string]NodeDTO) []string {
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		n := nodes[id]
		if n.Role != roleImage && !n.MediaDisplayOnly {
			out = append(out, id)
		}
	}
	return out
}
