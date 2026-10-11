package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video"
	"context"
	"fmt"
	"strings"
)

// prepareNodeRequest 隔离输入准备与调度；视频参考图严格校验，不静默丢弃。
func (s *service) prepareNodeRequest(ctx context.Context, n NodeDTO, upIDs []string, nodeByID map[string]NodeDTO, r *liveRun, req contract.RequestDTO, metadata contract.MetadataDTO) (contract.RequestDTO, error) {
	textIDs := textUpstreamIDs(upIDs, nodeByID)
	directText := make(map[string]bool, len(textIDs))
	for _, id := range textIDs {
		directText[id] = true
	}
	if n.Role == roleVideo {
		r.mu.Lock()
		r.states[n.ID].Status = "running"
		r.touch(n.ID)
		r.log("info", metadata.StartMessage)
		req.HasUpstream = len(textIDs) > 0
		// Video Prompt is already carried in req.Prompt. Keep the editable body
		// separate so a legacy Instr-only node is not appended twice by the
		// video task implementation.
		req.Input = n.Input
		if req.HasUpstream {
			req.Input = connectedInput(textIDs, r.states)
		}
		req.Memory = memoryContext(r.memory)
		r.mu.Unlock()
		req.Input = video.ResolveInput(req.Input, n.VideoInputOverride)
		err := s.prepareVideoReferences(ctx, n, upIDs, nodeByID, &req)
		return req, err
	}
	// 附件内容读取有 IO,放在锁外;结果与日志进锁后统一落地
	attTexts, attImages, attAudios, attLogs := s.loadAttachments(ctx, n, metadata)
	// 解析指令/提示词/输入里的 {{附件:名称}} 引用:文本附件内联到引用处(不再追加),
	// 图片附件替换为【图片附件·名称】标记(图片本体随请求带文件名标签下发)
	textByName := make(map[string]string, len(attTexts))
	for _, t := range attTexts {
		textByName[t.name] = t.content
	}
	imgNames := make(map[string]bool, len(attImages))
	for _, im := range attImages {
		imgNames[im.Name] = true
	}
	inlined := map[string]bool{}
	// Explicit {{任务:节点ID:标题}} references are resolved against a stable
	// snapshot of direct upstream outputs.  The snapshot is intentionally
	// taken before doing any asset I/O; upstream dependencies are complete by
	// the time this node is scheduled, and the lock need not span file reads.
	outputs := map[string]string{}
	r.mu.Lock()
	for _, id := range textIDs {
		if state := r.states[id]; state != nil {
			outputs[id] = state.Output
		}
	}
	r.mu.Unlock()
	taskInstruction := resolveTaskReferences(req.Instructions, directText, nodeByID, outputs)
	taskPrompt := resolveTaskReferences(req.Prompt, directText, nodeByID, outputs)
	taskInput := resolveTaskReferences(visibleInput(n), directText, nodeByID, outputs)
	if len(taskInstruction.Invalid)+len(taskPrompt.Invalid)+len(taskInput.Invalid) > 0 {
		invalid := append([]string{}, taskInstruction.Invalid...)
		invalid = append(invalid, taskPrompt.Invalid...)
		invalid = append(invalid, taskInput.Invalid...)
		return req, fmt.Errorf("文本上游引用无效: %s", strings.Join(uniqueStrings(invalid), "、"))
	}
	explicitTaskReference := taskInstruction.Found || taskPrompt.Found || taskInput.Found
	// Resolve attachment references independently for the hidden instruction,
	// task prompt, and editable input. Keeping the first two channels separate
	// is important: an instruction reference must remain provider context,
	// rather than becoming visible user input.
	instructions := resolveAttachmentRefs(taskInstruction.Text, textByName, imgNames, inlined)
	prompt := resolveAttachmentRefs(taskPrompt.Text, textByName, imgNames, inlined)
	// Keep the editable body separate from the legacy task prompt.  For an AI
	// node with no body, req.Prompt already carries n.Instr; falling back to
	// standaloneInput here would duplicate that prompt as user content.
	inputText := resolveAttachmentRefs(taskInput.Text, textByName, imgNames, inlined)
	// 解析 {{图片:节点ID:名称}} 引用:读取被引用节点(通常是上游图片块)的图片并入本次请求
	// 上游图片块的媒体也属于输入，直接随连线传递，不再依赖本任务的隐藏描述引用。
	upstreamMedia := ""
	if !metadata.SkipImages && !metadata.SkipAttachments {
		for _, id := range upIDs {
			for _, attachment := range nodeByID[id].Attachments {
				if attachment.Kind == "img" {
					upstreamMedia += fmt.Sprintf("{{图片:%s:%s}}", id, attachment.Name)
				}
			}
		}
	}
	refImages, refLogs := s.resolveNodeImageRefs(ctx, n.Title, []*string{&instructions, &prompt, &inputText, &upstreamMedia}, nodeByID, len(attImages))
	attImages = append(attImages, refImages...)
	attLogs = append(attLogs, refLogs...)
	// 解析 {{角色:名字}} 引用:注入角色卡摘要文本 + 主形象图
	charBriefs, charImages, charLogs := s.resolveCharacterRefs(ctx, n.Title, []*string{&instructions, &prompt, &inputText}, len(attImages))
	attImages = append(attImages, charImages...)
	attLogs = append(attLogs, charLogs...)
	r.mu.Lock()
	r.states[n.ID].Status = "running"
	r.touch(n.ID)
	r.log("info", metadata.StartMessage)
	for _, l := range attLogs {
		r.log(l.level, l.msg)
	}
	for _, t := range attTexts {
		if inlined[t.name] {
			r.log("info", fmt.Sprintf("「%s」文本附件「%s」已按 {{附件:名称}} 引用内联", n.Title, t.name))
		} else {
			r.log("info", fmt.Sprintf("「%s」已注入文本附件「%s」", n.Title, t.name))
		}
	}
	// 本任务附件/角色资料单独作为模型上下文，不污染连线输入。
	var parts []string
	for _, t := range attTexts {
		if !inlined[t.name] {
			parts = append(parts, t.content)
		}
	}
	parts = append(parts, charBriefs...)
	req.HasUpstream = len(textIDs) > 0
	if req.HasUpstream {
		// Without an explicit @ reference retain the historical automatic
		// fan-in, then append any local body the user entered.  Once a task
		// reference is present, it is the user's selection: do not also append
		// every upstream output (which would duplicate the selected text).
		automatic := connectedInput(textIDs, r.states)
		// IO passthrough nodes remain transparent: their historical local
		// Input is stale/compatibility data and must never be appended to a
		// connected source.  AI text nodes may keep an editable local body.
		localBody := inputText
		if n.IO {
			localBody = ""
		}
		if explicitTaskReference {
			req.Input = localBody
		} else {
			req.Input = joinTaskInput(automatic, localBody)
		}
		req.ReferenceText = strings.Join(parts, "\n\n")
	} else {
		if inputText != "" {
			parts = append([]string{inputText}, parts...)
		}
		req.Input = strings.Join(parts, "\n\n")
	}
	memCtx := memoryContext(r.memory)
	r.mu.Unlock()

	// Instructions and Prompt are sent through their dedicated request fields;
	// only the actual input/upstream output is assigned to req.Input.
	req.Instructions = instructions
	req.Prompt = prompt
	req.Memory = memCtx
	req.Images, req.Audios = taskImages(attImages), taskAudios(attAudios)

	return req, nil
}
