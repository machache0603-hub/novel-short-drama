package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"maps"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/video/miaowuai_store"
	"backend/internal/modules/workflow/internal/task/video/nocannobb_com"
	seedancedriver "backend/internal/modules/workflow/internal/task/video/xuetianai_com"
	"backend/internal/modules/workflow/internal/task/video/yihongapi_com"
)

// 视频媒体使用独立的严格读取流程：最多 9 张；任何缺失/越权/超限均在付费请求前失败。
// 这里只通过消费者 AssetReader 读取当前用户可访问的资产，绝不暴露公开下载路由。
func (s *service) prepareVideoReferences(ctx context.Context, node NodeDTO, upstream []string, nodes map[string]NodeDTO, req *contract.RequestDTO) error {
	_, _, browser := browserModel(node.Model)
	_, canvas := canvasModel(node.Model)
	seedance := s.videoModels != nil && s.videoModels.isSeedance(node.Model)
	remoteMedia := s.videoModels != nil && s.videoModels.usesRemoteMedia(node.Model)
	uploadedMedia := s.videoModels != nil && s.videoModels.usesUploadedMedia(node.Model)
	miaowuMedia := s.videoModels != nil && s.videoModels.isMiaowu(s.routedRef(node.Model, "video"))
	publicBase := ""
	if s.videoModels != nil {
		publicBase = s.videoModels.mediaPublicBase(s.routedRef(node.Model, "video"))
	}
	if a := admissionFrom(ctx, "video"); a != nil && len(a.targets) > 0 {
		p := a.targets[0]
		seedance = p.Protocol == seedancedriver.Protocol
		remoteMedia = seedance || p.Protocol == videotasks.Protocol || p.Protocol == miaowu.Protocol
		uploadedMedia = p.Protocol == yihong.Protocol
		miaowuMedia = p.Protocol == miaowu.Protocol
		publicBase = p.PublicBase
	}
	multimedia := remoteMedia || uploadedMedia || canvas
	maxImages, maxImageBytes, maxAudioBytes := 9, maxAttachmentImgLen, maxAttachmentAudLen
	if seedance || remoteMedia {
		maxImages = 30
		maxImageBytes = 30 << 20
		maxAudioBytes = 15 << 20
	}
	if uploadedMedia {
		maxImages, maxImageBytes = 30, 25<<20
	}
	if browser {
		maxImages, maxImageBytes = 9, browserReferenceImageBytes
	}
	if canvas {
		maxImages, maxImageBytes = 10, canvasReferenceImageBytes
	}
	// 只处理实际连线或显式节点引用的来源，不检查其他节点，也不改调用方快照。
	resolved := map[string]bool{}
	cloned := false
	resolveSource := func(id string) error {
		if resolved[id] {
			return nil
		}
		resolved[id] = true
		if source, exists := nodes[id]; exists && source.Role == roleImage {
			current, err := namedImageReferenceSource(source)
			if err != nil {
				return err
			}
			if !cloned {
				nodes = maps.Clone(nodes)
				cloned = true
			}
			nodes[id] = current
		}
		return nil
	}
	for _, id := range upstream {
		if err := resolveSource(id); err != nil {
			return err
		}
	}
	textFields := []*string{&req.Instructions, &req.Prompt, &req.Input}
	for _, field := range textFields {
		for _, match := range imgNodeRefRe.FindAllStringSubmatch(*field, -1) {
			if err := resolveSource(strings.TrimSpace(match[1])); err != nil {
				return err
			}
		}
	}
	aliases := followImageAssets(node, upstream, nodes)
	// Prompt, hidden instructions, and editable input can all contain media
	// references. Rewrite each field independently so instruction text never
	// becomes part of the visible input channel.
	referenceRE := regexp.MustCompile(`\{\{参考图:([^}]+)\}\}`)
	for _, field := range textFields {
		*field = referenceRE.ReplaceAllStringFunc(*field, func(token string) string {
			id := strings.TrimSuffix(strings.TrimPrefix(token, "{{参考图:"), "}}")
			if current := aliases[id]; current != "" {
				return "{{参考图:" + current + "}}"
			}
			return token
		})
	}
	if current := aliases[req.Video.FirstFrameAssetID]; current != "" {
		req.Video.FirstFrameAssetID = current
	}
	if current := aliases[req.Video.LastFrameAssetID]; current != "" {
		req.Video.LastFrameAssetID = current
	}
	refs := []AttachmentDTO{}
	seen := map[string]bool{}
	var refErr error
	add := func(att AttachmentDTO) {
		if att.AssetID == "" {
			refErr = fmt.Errorf("参考资料缺少资产 ID，请移除后重新上传")
			return
		}
		if att.AssetID != "" && !seen[att.AssetID] {
			refs = append(refs, att)
			seen[att.AssetID] = true
		}
	}
	for _, att := range node.Attachments {
		add(att)
	}
	for _, id := range upstream {
		for _, att := range nodes[id].Attachments {
			if nodes[id].MediaDisplayOnly && !multimedia && (att.Kind == "video" || att.Kind == "audio") {
				return fmt.Errorf("当前模型不支持连线的音视频参考素材，请选择支持该素材的模型")
			}
			if att.Kind == "img" || (nodes[id].MediaDisplayOnly && (att.Kind == "video" || att.Kind == "audio")) {
				add(att)
			}
		}
	}
	for _, field := range textFields {
		for _, match := range imgNodeRefRe.FindAllStringSubmatch(*field, -1) {
			source, ok := nodes[strings.TrimSpace(match[1])]
			if !ok {
				return fmt.Errorf("图片引用的任务不存在，请重新选择参考图")
			}
			index := slices.IndexFunc(source.Attachments, func(a AttachmentDTO) bool {
				return (source.Role == roleImage || a.Name == strings.TrimSpace(match[2])) && a.Kind == "img"
			})
			if index < 0 {
				return fmt.Errorf("引用的图片不存在，请重新选择参考图")
			}
			add(source.Attachments[index])
		}
	}
	var briefs []string
	charSeen := map[string]bool{}
	for _, field := range textFields {
		for _, match := range charRefRe.FindAllStringSubmatch(*field, -1) {
			name := strings.TrimSpace(match[1])
			if charSeen[name] {
				continue
			}
			charSeen[name] = true
			if s.chars == nil {
				return fmt.Errorf("角色资料服务不可用")
			}
			card, err := s.chars.CharacterCard(ctx, name)
			if err != nil {
				return fmt.Errorf("读取视频角色资料失败: %w", err)
			}
			briefs = append(briefs, characterBrief(card))
			if card.PrimaryAssetID != "" {
				add(AttachmentDTO{AssetID: card.PrimaryAssetID, Name: card.Name + "·主形象", Kind: "img"})
			}
		}
	}
	if refErr != nil {
		return refErr
	}
	// 首尾帧按明确的两个槽位读取，其他已上传图片保留作切换模式的素材，不发送给厂商。
	frames := req.Video.Mode == "frames" || req.Video.Mode == "first"
	if req.Video.Mode == "" {
		if provider, ok := s.videoProviderFor(ctx, node.Model).(interface {
			Modes() ([]contract.VideoModeDTO, string)
		}); ok {
			_, mode := provider.Modes()
			frames = mode == "frames"
		}
	}
	texts := map[string]string{}
	imageLabels := map[string]string{}
	canvasReferenceIndices := map[string]int{}
	totalMediaBytes := 0
	for _, att := range refs {
		if att.Kind == "video" && !multimedia {
			continue
		} // 上传的视频仅供预览。
		if frames && att.Kind == "img" && att.AssetID != req.Video.FirstFrameAssetID && (req.Video.Mode == "first" || att.AssetID != req.Video.LastFrameAssetID) {
			continue
		}
		if s.assets == nil {
			return fmt.Errorf("资产服务不可用，无法读取视频参考资料")
		}
		file, err := s.assets.ReadAsset(ctx, att.AssetID)
		if err != nil {
			return fmt.Errorf("读取视频参考资料失败: %w", err)
		}
		item := contract.MediaInputDTO{AssetID: att.AssetID, Name: att.Name, Mime: file.Mime, Data: file.Data}
		if snapshot, _ := ctx.Value(nodeVideoReferenceSnapshotKey{}).(bool); snapshot && !browser && !canvas {
			item.SHA256 = fmt.Sprintf("%x", sha256.Sum256(file.Data))
			item.Size = int64(len(file.Data))
		}

		if (browser || canvas) && item.Name == "" {
			item.Name = file.Name
		}
		if canvas {
			item.ReferenceIndex = len(req.Images) + len(req.Videos)
		}
		if browser {
			totalMediaBytes += len(file.Data)
			if totalMediaBytes > browserReferenceTotalBytes {
				return browserError("本次参考素材合计超过本站个人账号连接的 200MB 上限，请减少或压缩素材")
			}
			// The browser later fetches authorized assets one at a time. Retain
			// only their identifiers here, not nine large image buffers.
			item.Data = nil
			item.SHA256 = fmt.Sprintf("%x", sha256.Sum256(file.Data))
		}
		if uploadedMedia {
			totalMediaBytes += len(file.Data)
			if totalMediaBytes > 250<<20 {
				return fmt.Errorf("本次参考素材合计不能超过 250MB")
			}
		}
		if remoteMedia && (att.Kind == "img" || att.Kind == "audio" || att.Kind == "video") {
			if s.videoLinks == nil {
				return fmt.Errorf("素材签名服务未初始化")
			}
			item.Data = nil // Seedance uses signed URLs; do not retain all media bytes in memory.
			lifetime := time.Hour
			if miaowuMedia {
				lifetime = 2 * time.Hour
			}
			item.URL, err = s.videoLinks.linkFor(ctx, publicBase, att.AssetID, lifetime)
			if err != nil {
				return err
			}
		}
		switch {
		case att.Kind == "img" || strings.HasPrefix(file.Mime, "image/"):
			if browser && len(file.Data) == 0 {
				return browserError(videoReferenceImageError(len(req.Images)+1, item.Name, "为空文件，请重新上传").Error())
			}
			if browser && len(file.Data) > maxImageBytes {
				return browserError(videoReferenceImageError(len(req.Images)+1, item.Name, fmt.Sprintf("为 %.1fMB，超过本站个人账号连接的单张 30MB 上限，请压缩后重试", float64(len(file.Data))/(1<<20))).Error())
			}
			if canvas && (len(file.Data) == 0 || len(file.Data) > maxImageBytes) {
				return canvasError(videoReferenceImageError(len(req.Images)+1, item.Name, "为空文件或超过 20MB 单张上限，请检查原素材").Error())
			}
			if len(file.Data) == 0 || len(file.Data) > maxImageBytes {
				return fmt.Errorf("参考图片不能为空，且单张不能超过 %dMB", maxImageBytes>>20)
			}
			if len(req.Images) >= maxImages {
				if browser {
					return browserError("本站个人账号连接最多支持 9 张参考图，请移除多余图片")
				}
				return fmt.Errorf("视频参考图最多 %d 张，请移除多余图片", maxImages)
			}
			if remoteMedia && !miaowuMedia {
				if cfg, _, e := image.DecodeConfig(bytes.NewReader(file.Data)); e == nil {
					ratio := float64(cfg.Width) / float64(cfg.Height)
					if cfg.Width < 300 || cfg.Width > 6000 || cfg.Height < 300 || cfg.Height > 6000 || ratio < 0.4 || ratio > 2.5 {
						return fmt.Errorf("Seedance 图片宽高须为 300～6000 像素，宽高比 0.4～2.5")
					}
				}
			}
			if canvas {
				item, err = compactCanvasReference(item, "image", len(req.Images)+1)
				if err != nil {
					return err
				}
			}
			if browser {
				_, mime, err := videoReferenceImageConfig(file.Data, len(req.Images)+1, item.Name)
				if err != nil {
					return browserError(err.Error())
				}
				item.Mime, item.Name = mime, videoReferenceFilename(item.Name, mime)
			}
			item.Name = imageReferenceSnapshotName(att.Name, file)
			if snapshot, _ := ctx.Value(nodeVideoReferenceSnapshotKey{}).(bool); snapshot && !browser && !canvas {
				item.Data = nil
			}
			req.Images = append(req.Images, item)
			if canvas {
				canvasReferenceIndices[att.AssetID] = item.ReferenceIndex
			}
			label := fmt.Sprintf("图片%d", len(req.Images))
			if frames {
				if att.AssetID == req.Video.FirstFrameAssetID {
					label = "首帧"
				} else {
					label = "尾帧"
				}
			}
			imageLabels[att.AssetID] = label
		case att.Kind == "audio" || strings.HasPrefix(file.Mime, "audio/"):
			if canvas {
				return canvasError("开发文档未提供音频上传协议，画布协议当前不支持参考音频")
			}
			if len(file.Data) > maxAudioBytes {
				return fmt.Errorf("参考音频不能超过 %dMB", maxAudioBytes>>20)
			}
			if snapshot, _ := ctx.Value(nodeVideoReferenceSnapshotKey{}).(bool); snapshot && !browser && !canvas {
				item.Data = nil
			}
			req.Audios = append(req.Audios, item)
			if multimedia {
				imageLabels[att.AssetID] = fmt.Sprintf("音频%d", len(req.Audios))
			}
		case att.Kind == "video" || strings.HasPrefix(file.Mime, "video/"):
			if canvas && (len(file.Data) > canvasReferenceVideoBytes || len(req.Videos) >= 1) {
				return canvasError("画布协议最多支持 1 段不超过 100MB 的 MP4 参考视频")
			}
			if uploadedMedia && len(file.Data) > 100<<20 {
				return fmt.Errorf("易红参考视频不能超过 100MB")
			}
			if len(file.Data) == 0 || len(file.Data) > 200<<20 {
				return fmt.Errorf("参考视频不能为空且不超过 200MB")
			}
			if canvas {
				item, err = compactCanvasReference(item, "video")
				if err != nil {
					return err
				}
			}
			if snapshot, _ := ctx.Value(nodeVideoReferenceSnapshotKey{}).(bool); snapshot && !browser && !canvas {
				item.Data = nil
			}
			req.Videos = append(req.Videos, item)
			if canvas {
				canvasReferenceIndices[att.AssetID] = item.ReferenceIndex
			}
			if multimedia {
				imageLabels[att.AssetID] = fmt.Sprintf("视频%d", len(req.Videos))
			}
		case utf8.Valid(file.Data):
			if utf8.RuneCount(file.Data) > maxAttachmentText {
				return fmt.Errorf("文本附件超过 %d 字，请精简后生成", maxAttachmentText)
			}
			texts[att.Name] = string(file.Data)
		default:
			return fmt.Errorf("不支持的视频参考资料类型，请移除该附件")
		}
	}
	// 使用资产 ID 的引用不受文件重名、重排或改名影响，发送前再映射为对应槽位名称。
	markers, markerLabels := map[string]string{}, map[string]string{}
	markerPrefix := "\ue000" + randHex(16) + ":"
	renderReference := func(assetID string) string {
		if canvas {
			return fmt.Sprintf("{{ref %d}}", canvasReferenceIndices[assetID]+1)
		}
		label := "【" + imageLabels[assetID] + "】"
		if !browser {
			return label
		}
		marker := markerPrefix + assetID + "\ue001"
		markers[marker], markerLabels[marker] = assetID, label
		return marker
	}
	for _, field := range textFields {
		*field = referenceRE.ReplaceAllStringFunc(*field, func(token string) string {
			id := referenceRE.FindStringSubmatch(token)[1]
			if label := imageLabels[id]; label != "" {
				return renderReference(id)
			}
			refErr = fmt.Errorf("提示词引用了未选中的参考图，请重新插入引用")
			return token
		})
	}
	if refErr != nil {
		return refErr
	}
	for _, field := range textFields {
		*field = imgNodeRefRe.ReplaceAllStringFunc(*field, func(token string) string {
			match := imgNodeRefRe.FindStringSubmatch(token)
			for _, att := range nodes[strings.TrimSpace(match[1])].Attachments {
				if (nodes[strings.TrimSpace(match[1])].Role == roleImage || att.Name == strings.TrimSpace(match[2])) && imageLabels[att.AssetID] != "" {
					return renderReference(att.AssetID)
				}
			}
			refErr = fmt.Errorf("提示词中的图片未被选为首尾帧，请调整引用或参数")
			return token
		})
	}
	if refErr != nil {
		return refErr
	}
	used := map[string]bool{}
	for _, field := range textFields {
		*field = attRefRe.ReplaceAllStringFunc(*field, func(token string) string {
			name := strings.TrimSpace(attRefRe.FindStringSubmatch(token)[1])
			matches := 0
			for _, att := range refs {
				if att.Name == name && imageLabels[att.AssetID] != "" {
					matches++
				}
			}
			if matches > 1 {
				message := "附件引用存在重名，请改用参考素材的固定序号或资产引用"
				if canvas {
					refErr = canvasError(message)
				} else if browser {
					refErr = browserError(message)
				} else {
					refErr = fmt.Errorf("%s", message)
				}
				return token
			}
			if text, ok := texts[name]; ok {
				used[name] = true
				return text
			}
			for _, att := range refs {
				if att.Name == name && imageLabels[att.AssetID] != "" {
					return renderReference(att.AssetID)
				}
			}
			refErr = fmt.Errorf("提示词中的附件引用已失效，请重新选择")
			return token
		})
	}
	if refErr != nil {
		return refErr
	}
	for _, att := range refs {
		if text, ok := texts[att.Name]; ok && !used[att.Name] {
			briefs = append(briefs, text)
			used[att.Name] = true
		}
	}
	req.ReferenceText = strings.Join(briefs, "\n\n")
	if browser {
		req.BrowserPrompt = &contract.BrowserPromptDTO{Instructions: req.Instructions, Prompt: req.Prompt, Input: req.Input, Assets: markers}
		for _, field := range textFields {
			for marker, label := range markerLabels {
				*field = strings.ReplaceAll(*field, marker, label)
			}
		}
	}
	return nil
}
