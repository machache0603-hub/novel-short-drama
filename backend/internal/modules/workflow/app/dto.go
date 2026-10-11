package app

import "backend/internal/modules/workflow/domain"

// Workflow DTOs live in domain so feature packages share one stable contract.
type NodeDTO = domain.NodeDTO
type ImageConfigDTO = domain.ImageConfigDTO
type ImageVersionDTO = domain.ImageVersionDTO
type ImageModelDTO = domain.ImageModelDTO
type ImageModelsDTO = domain.ImageModelsDTO
type VideoParamsDTO = domain.VideoParamsDTO
type AttachmentDTO = domain.AttachmentDTO
type PortDTO = domain.PortDTO
type EdgeDTO = domain.EdgeDTO
type WorkflowDTO = domain.WorkflowDTO
type WorkflowListItem = domain.WorkflowListItem
type WorkflowDetail = domain.WorkflowDetail
type CreateReq = domain.CreateReq
type SaveReq = domain.SaveReq
type GroupDTO = domain.GroupDTO
type RunReq = domain.RunReq
type MemoryUpsertReq = domain.MemoryUpsertReq
type ModelDTO = domain.ModelDTO
type UserModelReq = domain.UserModelReq
type VideoModelDTO = domain.VideoModelDTO
type VideoModelsResp = domain.VideoModelsResp
type UserVideoModelReq = domain.UserVideoModelReq
type TemplateDTO = domain.TemplateDTO
type TemplateReq = domain.TemplateReq
type AssistReq = domain.AssistReq
type AssistKindResult = domain.AssistKindResult
type AssistNodeResult = domain.AssistNodeResult
type AssistResp = domain.AssistResp
type NodeRunDTO = domain.NodeRunDTO
type InputSnapshotDTO = domain.InputSnapshotDTO
type VideoSnapshotDTO = domain.VideoSnapshotDTO
type RunSummaryDTO = domain.RunSummaryDTO
type LogEntry = domain.LogEntry
type MemoryEntry = domain.MemoryEntry
type RunDTO = domain.RunDTO
type ImageGenerationDTO = domain.ImageGenerationDTO
type NodeResultDTO = domain.NodeResultDTO

const (
	roleImage = domain.RoleImage
	roleVideo = domain.RoleVideo
)
