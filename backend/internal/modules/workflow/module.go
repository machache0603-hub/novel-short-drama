// Package workflow exposes the public composition boundary for the workflow module.
// Implementation and feature tests live under workflow/app; this package intentionally
// contains only stable API aliases and the constructor used by the server.
package workflow

import (
	"log/slog"

	"backend/internal/modules/workflow/app"
	"backend/internal/pkg/netguard"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Module = app.Module
type UsageSnapshot = app.UsageSnapshot
type Service = app.Service
type AssetFile = app.AssetFile
type AgentImage = app.AgentImage
type AgentEstimateDTO = app.AgentEstimateDTO
type AssetReader = app.AssetReader
type AssetWriter = app.AssetWriter
type CharacterCard = app.CharacterCard
type CharacterReader = app.CharacterReader
type Repository = app.Repository
type Billing = app.Billing
type PlatformAI = app.PlatformAI
type PlatformVideo = app.PlatformVideo
type RunLimitsDTO = app.RunLimitsDTO
type ConcurrencySettingsDTO = app.ConcurrencySettingsDTO
type RunUpdateDTO = app.RunUpdateDTO
type ExternalVideoRequest = app.ExternalVideoRequest
type ExternalVideoMedia = app.ExternalVideoMedia
type ExternalVideoRoute = app.ExternalVideoRoute
type ExternalVideoPrepared = app.ExternalVideoPrepared
type ExternalVideoResult = app.ExternalVideoResult
type ExternalVideoError = app.ExternalVideoError

type NodeDTO = app.NodeDTO
type ImageConfigDTO = app.ImageConfigDTO
type ImageVersionDTO = app.ImageVersionDTO
type ImageModelDTO = app.ImageModelDTO
type ImageModelsDTO = app.ImageModelsDTO
type VideoParamsDTO = app.VideoParamsDTO
type AttachmentDTO = app.AttachmentDTO
type PortDTO = app.PortDTO
type EdgeDTO = app.EdgeDTO
type WorkflowDTO = app.WorkflowDTO
type WorkflowListItem = app.WorkflowListItem
type WorkflowDetail = app.WorkflowDetail
type CreateReq = app.CreateReq
type SaveReq = app.SaveReq
type GroupDTO = app.GroupDTO
type RunReq = app.RunReq
type ModelDTO = app.ModelDTO
type UserModelReq = app.UserModelReq
type VideoModelDTO = app.VideoModelDTO
type VideoModelsResp = app.VideoModelsResp
type UserVideoModelReq = app.UserVideoModelReq
type TemplateDTO = app.TemplateDTO
type TemplateReq = app.TemplateReq
type AssistReq = app.AssistReq
type AssistKindResult = app.AssistKindResult
type AssistResp = app.AssistResp
type NodeRunDTO = app.NodeRunDTO
type InputSnapshotDTO = app.InputSnapshotDTO
type VideoSnapshotDTO = app.VideoSnapshotDTO
type RunSummaryDTO = app.RunSummaryDTO
type LogEntry = app.LogEntry
type MemoryEntry = app.MemoryEntry
type RunDTO = app.RunDTO
type ImageGenerationDTO = app.ImageGenerationDTO
type NodeResultDTO = app.NodeResultDTO

func New(dataDir string, platforms []PlatformAI, videoPlatforms []PlatformVideo, videoResolver netguard.Resolver, logger *slog.Logger, pool *pgxpool.Pool, assets AssetReader, assetSink AssetWriter, chars CharacterReader, limits RunLimitsDTO, ownerIDs ...int64) (*Module, error) {
	return app.New(dataDir, platforms, videoPlatforms, videoResolver, logger, pool, assets, assetSink, chars, limits, ownerIDs...)
}
