package workflowhttp

import (
	"context"
	"net/http"

	"backend/internal/modules/workflow/domain"
)

type Service interface {
	TrashedWorkflows(context.Context) ([]domain.TrashedWorkflow, error)
	TrashWorkflow(context.Context, string) error
	RestoreWorkflow(context.Context, string) (domain.WorkflowListItem, error)
	VideoBatch(context.Context, string) (*domain.VideoBatchDTO, error)
	SubmitVideoBatch(context.Context, string, domain.VideoBatchRequest) (*domain.VideoBatchDTO, error)
	ControlVideoBatch(context.Context, string, domain.VideoBatchAction) (*domain.VideoBatchDTO, error)
	TaskDefaults(context.Context) (domain.TaskDefaultsDTO, error)
	SaveTaskDefaults(context.Context, domain.TaskDefaultsDTO) (domain.TaskDefaultsDTO, error)
	ImageModels(context.Context) (domain.ImageModelsDTO, error)
	GenerateImage(context.Context, string, string) error
	ImageGeneration(context.Context, string, string) (domain.NodeDTO, error)
	PauseImageGeneration(context.Context, string, string, string) (domain.NodeDTO, error)
	ResumeImageGeneration(context.Context, string, string, string) (domain.NodeDTO, error)
	List(context.Context) ([]domain.WorkflowListItem, error)
	Create(context.Context, string) (domain.WorkflowDetail, error)
	Get(context.Context, string) (domain.WorkflowDetail, error)
	GetPreview(context.Context, string) (domain.WorkflowDetail, error)
	GetCanvas(context.Context, string) (domain.WorkflowDetail, error)
	ResultDetail(context.Context, string, string, string) (domain.NodeDTO, error)
	RunPreview(context.Context, string, string) (domain.RunDTO, error)
	RunOutputs(context.Context, string, string, []string) (map[string]domain.NodeRunDTO, error)
	RunSummaries(context.Context, string) ([]domain.RunSummaryDTO, error)
	Save(context.Context, string, domain.SaveReq) error
	SaveCanvas(context.Context, string, domain.SaveReq) (domain.CanvasSaveResult, error)
	StartRun(context.Context, string, string, string) (string, error)
	RetryBrowserVideo(context.Context, string, string) (string, error)
	RunStatus(context.Context, string, string) (domain.RunDTO, error)
	RunUpdates(context.Context, string, string, uint64) (domain.RunUpdateDTO, error)
	WatchBrowserRun(context.Context, string, string) (<-chan struct{}, func(), error)
	StopRun(context.Context, string, string) error
	Assist(context.Context, domain.AssistReq) (domain.AssistResp, error)
	Models(context.Context) ([]domain.ModelDTO, error)
	CreateModel(context.Context, domain.UserModelReq) (domain.ModelDTO, error)
	UpdateModel(context.Context, string, domain.UserModelReq) (domain.ModelDTO, error)
	DeleteModel(context.Context, string) error
	VideoModels(context.Context) (domain.VideoModelsResp, error)
	CreateVideoModel(context.Context, domain.UserVideoModelReq) (domain.VideoModelDTO, error)
	UpdateVideoModel(context.Context, string, domain.UserVideoModelReq) (domain.VideoModelDTO, error)
	DeleteVideoModel(context.Context, string) error
	Templates(context.Context) ([]domain.TemplateDTO, error)
	CreateTemplate(context.Context, domain.TemplateReq) (domain.TemplateDTO, error)
	DeleteTemplate(context.Context, string) error
}

type ImageModelsDTO = domain.ImageModelsDTO
type CreateReq = domain.CreateReq
type NodeDTO = domain.NodeDTO
type WorkflowListItem = domain.WorkflowListItem
type WorkflowDetail = domain.WorkflowDetail
type SaveReq = domain.SaveReq
type RunReq = domain.RunReq
type AssistReq = domain.AssistReq
type UserModelReq = domain.UserModelReq
type UserVideoModelReq = domain.UserVideoModelReq
type TemplateReq = domain.TemplateReq

func NewHandler(svc Service) *Handler { return &Handler{svc: svc} }

func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	h.registerTextCatalog(mux)
	mux.HandleFunc("GET /api/workflows/trash", h.trashedWorkflows)
	mux.HandleFunc("POST /api/workflows/{id}/trash", h.trashWorkflow)
	mux.HandleFunc("POST /api/workflows/{id}/restore", h.restoreWorkflow)
	mux.HandleFunc("GET /api/workflows/{id}/video-batch", h.videoBatch)
	mux.HandleFunc("POST /api/workflows/{id}/video-batch", h.submitVideoBatch)
	mux.HandleFunc("POST /api/workflows/{id}/video-batch/control", h.controlVideoBatch)
	mux.HandleFunc("GET /api/workflows/task-defaults", h.taskDefaults)
	mux.HandleFunc("PUT /api/workflows/task-defaults", h.saveTaskDefaults)
	mux.HandleFunc("GET /api/workflows/image-models", h.imageModels)
	mux.HandleFunc("POST /api/workflows/{id}/nodes/{nodeId}/generate-image", h.generateImage)
	mux.HandleFunc("GET /api/workflows/{id}/nodes/{nodeId}/image-generation", h.imageGeneration)
	mux.HandleFunc("POST /api/workflows/{id}/nodes/{nodeId}/image-generation/pause", h.pauseImageGeneration)
	mux.HandleFunc("POST /api/workflows/{id}/nodes/{nodeId}/image-generation/resume", h.resumeImageGeneration)
	mux.HandleFunc("POST /api/workflows/{id}/nodes/{nodeId}/image-submissions", h.submitNodeImage)
	mux.HandleFunc("GET /api/workflows/{id}/nodes/{nodeId}/image-submissions/{submissionId}", h.nodeImageSubmission)
	mux.HandleFunc("GET /api/workflows/{id}/nodes/{nodeId}/image-result", h.nodeImageResult)
	mux.HandleFunc("GET /api/workflows/{id}/image-generations", h.nodeImageStates)
	mux.HandleFunc("GET /api/workflows/{id}/history/{runId}", h.runPreview)
	mux.HandleFunc("POST /api/workflows/{id}/runs/{runId}/outputs", h.runOutputs)
	mux.HandleFunc("GET /api/workflows/{id}/runs/{runId}/updates", h.runUpdates)
	mux.HandleFunc("GET /api/workflows/{id}/video-runs", h.videoRuns)
	mux.HandleFunc("POST /api/workflows/{id}/nodes/{nodeId}/video-submissions", h.submitNodeVideo)
	mux.HandleFunc("GET /api/workflows/{id}/nodes/{nodeId}/video-submissions/{submissionId}", h.nodeVideoSubmission)
	mux.HandleFunc("POST /api/workflows/{id}/nodes/{nodeId}/video-submissions/{submissionId}/resolve", h.resolveNodeVideoSubmission)
	mux.HandleFunc("GET /api/workflows/{id}/nodes/{nodeId}/video-result", h.nodeVideoResult)
	mux.HandleFunc("GET /api/workflows/{id}/runs/{runId}/events", h.runEvents)
	mux.HandleFunc("GET /api/workflows", h.list)
	mux.HandleFunc("POST /api/workflows", h.create)
	mux.HandleFunc("POST /api/workflows/assist", h.assist)
	mux.HandleFunc("GET /api/workflows/models", h.models)
	mux.HandleFunc("POST /api/workflows/models", h.createModel)
	mux.HandleFunc("PUT /api/workflows/models/{modelId}", h.updateModel)
	mux.HandleFunc("DELETE /api/workflows/models/{modelId}", h.deleteModel)
	mux.HandleFunc("GET /api/workflows/video-models", h.videoModels)
	mux.HandleFunc("POST /api/workflows/video-models", h.createVideoModel)
	mux.HandleFunc("PUT /api/workflows/video-models/{modelId}", h.updateVideoModel)
	mux.HandleFunc("DELETE /api/workflows/video-models/{modelId}", h.deleteVideoModel)
	mux.HandleFunc("GET /api/workflows/templates", h.templates)
	mux.HandleFunc("POST /api/workflows/templates", h.createTemplate)
	mux.HandleFunc("DELETE /api/workflows/templates/{tplId}", h.deleteTemplate)
	mux.HandleFunc("GET /api/workflows/{id}", h.get)
	mux.HandleFunc("GET /api/workflows/{id}/canvas", h.canvas)
	mux.HandleFunc("GET /api/workflows/{id}/nodes/{nodeId}/results/{resultId}", h.resultDetail)
	mux.HandleFunc("PUT /api/workflows/{id}", h.save)
	mux.HandleFunc("POST /api/workflows/{id}/run", h.run)
	mux.HandleFunc("GET /api/workflows/{id}/history", h.runHistory)
	mux.HandleFunc("GET /api/workflows/{id}/runs/{runId}", h.runStatus)
	mux.HandleFunc("POST /api/workflows/{id}/runs/{runId}/stop", h.stopRun)
	mux.HandleFunc("POST /api/workflows/{id}/runs/{runId}/retry-video", h.retryBrowserVideo)
}

// Run is exposed for composition-level tests and embedders that register a single endpoint.
func (h *Handler) Run(w http.ResponseWriter, r *http.Request) { h.run(w, r) }
