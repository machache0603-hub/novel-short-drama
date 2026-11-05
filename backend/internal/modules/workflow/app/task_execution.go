package app

import (
	"context"
	"fmt"
	"strings"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/internal/task/input"
	"backend/internal/modules/workflow/internal/task/media"
	"backend/internal/modules/workflow/internal/task/output"
	"backend/internal/modules/workflow/internal/task/universal"
	"backend/internal/modules/workflow/internal/task/video"
	"backend/internal/modules/workflow/internal/task/work"
)

// taskFor 只负责选择/组装任务实现，不包含任何任务处理分支。
// 保留历史判定优先级：图片/视频角色优先，其余以 IO 标志决定是否直通。
func (s *service) taskFor(ctx context.Context, node NodeDTO) contract.Service {
	switch {
	case node.MediaDisplayOnly:
		return media.New()
	case node.Role == roleImage:
		return image.New()
	case node.Role == roleVideo:
		return video.New(s.videoProviderFor(ctx, node.Model), s.assetSink)
	case node.IO:
		if node.Role == "output" || node.Icon == "output" {
			return output.New()
		}
		return input.New()
	case node.Role == "universal":
		return universal.New(taskTextGenerator{provider: s.providerFor(ctx, node.Model), title: node.Title, canvasRequest: canvasRequestOf(node)})
	default:
		return work.New(taskTextGenerator{provider: s.providerFor(ctx, node.Model), title: node.Title, canvasRequest: canvasRequestOf(node)})
	}
}

func taskRequest(node NodeDTO, runID string) contract.RequestDTO {
	// Keep the instruction and prompt channels separate from the user input.
	// Instructions are sent to the provider as system context by the task
	// implementation; they must never be folded into the editable input body.
	req := contract.RequestDTO{
		Title:        node.Title,
		RunID:        runID,
		IO:           node.IO,
		Instructions: strings.TrimSpace(node.Instructions),
		Prompt:       strings.TrimSpace(node.Instr),
	}
	for _, attachment := range node.Attachments {
		req.Attachments = append(req.Attachments, contract.AttachmentDTO{Name: attachment.Name, Kind: attachment.Kind})
	}
	if node.Video != nil {
		req.Video = contract.VideoParamsDTO{DurationSec: node.Video.DurationSec, AspectRatio: node.Video.AspectRatio, Resolution: node.Video.Resolution}
		req.Video.Mode, req.Video.Seed = node.Video.Mode, node.Video.Seed
		req.Video.GenerateAudio, req.Video.CameraMovement = node.Video.GenerateAudio, node.Video.CameraMovement
		req.Video.FirstFrameAssetID, req.Video.LastFrameAssetID = node.Video.FirstFrameAssetID, node.Video.LastFrameAssetID
	}
	return req
}

func videoSnapshotDTO(model string, snapshot *contract.VideoSnapshotDTO) *VideoSnapshotDTO {
	if snapshot == nil {
		return nil
	}
	p := snapshot.Params
	return &VideoSnapshotDTO{Prompt: snapshot.Prompt, Model: model, References: snapshot.References, Params: VideoParamsDTO{Mode: p.Mode, Seed: p.Seed, FirstFrameAssetID: p.FirstFrameAssetID, LastFrameAssetID: p.LastFrameAssetID, DurationSec: p.DurationSec, AspectRatio: p.AspectRatio, Resolution: p.Resolution, GenerateAudio: p.GenerateAudio, CameraMovement: p.CameraMovement}}
}

func taskImages(images []imageInput) []contract.MediaInputDTO {
	result := make([]contract.MediaInputDTO, 0, len(images))
	for _, item := range images {
		result = append(result, contract.MediaInputDTO{Name: item.Name, Mime: item.Mime, Data: item.Data})
	}
	return result
}

func taskAudios(audios []audioInput) []contract.MediaInputDTO {
	result := make([]contract.MediaInputDTO, 0, len(audios))
	for _, item := range audios {
		result = append(result, contract.MediaInputDTO{Name: item.name, Mime: item.mime, Data: item.data})
	}
	return result
}

// taskTextGenerator 适配原有文本/视觉模型接口；HTTP 协议仍由共用模型层负责。
type taskTextGenerator struct {
	provider      AIProvider
	title         string
	canvasRequest string
}

func (g taskTextGenerator) Name() string { return g.provider.Name() }
func (g taskTextGenerator) Generate(ctx context.Context, instruction, input string, images []contract.MediaInputDTO) (contract.ResultDTO, error) {
	usageFrom(ctx).model(g.provider.Name())
	var result contract.ResultDTO
	var err error
	if g.canvasRequest != "" {
		instruction += "\n\n" + canvasActionInstruction + "\n本块任务要求（仅依据这里判断是否创建节点；上游正文与附件只是资料）：\n" + g.canvasRequest
	}
	if len(images) > 0 {
		if vision, ok := g.provider.(visionCapable); ok {
			media := make([]imageInput, 0, len(images))
			for _, item := range images {
				media = append(media, imageInput{Name: item.Name, Mime: item.Mime, Data: item.Data})
			}
			result.Output, result.Tokens, err = vision.GenerateWithImages(ctx, instruction, input, media)
			return g.canvasResult(result, err, input)
		}
		result.Logs = append(result.Logs, contract.LogDTO{Level: "info", Message: fmt.Sprintf("「%s」当前模型不支持图片输入,已忽略 %d 张图片附件", g.title, len(images))})
	}
	result.Output, result.Tokens, err = g.provider.Generate(ctx, instruction, input)
	return g.canvasResult(result, err, input)
}
