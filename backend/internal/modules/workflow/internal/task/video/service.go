// Package video 实现视频任务块，包括提示词、参考媒体、生成参数及产物入库。
package video

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"fmt"
	"strings"
)

const OutputDir = "工作流产物"

// AssetWriter 只依赖本任务需要的资产写入能力，具体模块由工作流组装层注入。
type AssetWriter interface {
	SaveAsset(ctx context.Context, dir, name string, data []byte) (id, savedName string, err error)
}

type Service = contract.Service
type service struct {
	generator Generator
	assets    AssetWriter
}

func New(generator Generator, assets AssetWriter) Service {
	return service{generator: generator, assets: assets}
}

func (s service) Metadata(_ context.Context, req contract.RequestDTO) contract.MetadataDTO {
	message := fmt.Sprintf("「%s」开始执行(视频生成,接入 %s)", req.Title, s.generator.Name())
	if params := videoParamsText(req.Video); params != "" {
		message += "(" + params + ")"
	}
	return contract.MetadataDTO{StartMessage: message, SkipImages: req.IO, AllowAudio: true}
}

func (s service) Execute(ctx context.Context, req contract.RequestDTO) (contract.ResultDTO, error) {
	if err := ctx.Err(); err != nil {
		return contract.ResultDTO{}, fmt.Errorf("execute video task: %w", err)
	}
	prompt := strings.TrimSpace(contract.BuildInstruction(req.Instructions, req.Prompt, req.ReferenceText))
	if req.Input != "" {
		if prompt == "" {
			prompt = req.Input
		} else {
			prompt += "\n\n" + req.Input
		}
	}
	contract.ReportVideoStage(ctx, "provider_queue")
	media, tokens, err := s.generator.GenerateVideo(ctx, RequestDTO{Prompt: prompt, Images: req.Images, Audios: req.Audios, Videos: req.Videos, Params: req.Video})
	if err != nil {
		return contract.ResultDTO{}, fmt.Errorf("generate video task: %w", err)
	}
	if err := ctx.Err(); err != nil {
		return contract.ResultDTO{}, fmt.Errorf("execute video task: %w", err)
	}
	if s.assets == nil {
		return contract.ResultDTO{}, fmt.Errorf("资产模块未接入,无法保存视频产物")
	}
	contract.ReportVideoStage(ctx, "saving")
	name := contract.GeneratedAssetName(req.Title, media.Mime, media.Name)
	assetID, savedName, err := s.assets.SaveAsset(ctx, OutputDir, name, media.Data)
	if err != nil {
		return contract.ResultDTO{}, fmt.Errorf("save video task output: %w", err)
	}
	return contract.ResultDTO{
		VideoSnapshot: requestSnapshot(prompt, req),
		OutputAssetID: assetID, OutputMime: media.Mime, Tokens: tokens,
		Output: fmt.Sprintf("【视频产物】已生成并存入资产库「%s/%s」(参考图 %d 张,参考音频 %d 段)", OutputDir, savedName, len(req.Images), len(req.Audios)),
	}, nil
}

func requestSnapshot(prompt string, req contract.RequestDTO) *contract.VideoSnapshotDTO {
	refs := make([]string, 0, len(req.Images)+len(req.Audios))
	for _, media := range req.Images {
		refs = append(refs, media.Name)
	}
	for _, media := range append(append([]contract.MediaInputDTO{}, req.Audios...), req.Videos...) {
		refs = append(refs, media.Name)
	}
	return &contract.VideoSnapshotDTO{Prompt: prompt, Params: req.Video, References: refs}
}
