package repository

import (
	"context"
	"crypto/rand"
	"encoding/hex"

	"backend/internal/modules/workflow/domain"
)

// WorkflowFile is the persisted aggregate for a workflow definition, memory pool,
// current run and retained run history.
type WorkflowFile struct {
	// 全图旧入口受理但尚未归档的私有价格与执行快照，不通过画布保存请求接收。
	AcceptedRuns    map[string]domain.RunDTO               `json:"acceptedRuns,omitempty"`
	NodeSubmissions map[string]domain.NodeSubmissionRecord `json:"nodeSubmissions,omitempty"`
	// 图片独立受理记录；PG 整图保存同样保留该命名空间，文件模式存放在 .node-image-submissions。
	NodeImageSubmissions     map[string]domain.NodeSubmissionRecord `json:"nodeImageSubmissions,omitempty"`
	IndependentRuns          map[string]domain.RunDTO               `json:"independentRuns,omitempty"`
	NodeDraftSequence        uint64                                 `json:"nodeDraftSequence,omitempty"`
	ExpectedNodeVersions     map[string]string                      `json:"-"`
	ExpectedImageMergeStates map[string]string                      `json:"-"` // 仅本次保存：包含普通块的合并CAS，不落盘。
	TrashedAt                string                                 `json:"trashedAt,omitempty"`
	VideoBatch               *VideoBatchRecord                      `json:"videoBatch,omitempty"`
	VideoBatchHistory        []domain.VideoBatchDTO                 `json:"videoBatchHistory,omitempty"`
	DeletedNodeHistory       []domain.NodeDTO                       `json:"deletedNodeHistory,omitempty"`
	RunSummaries             []domain.RunSummaryDTO                 `json:"runSummaries,omitempty"`
	RunIDs                   []string                               `json:"runIds,omitempty"`
	LastRunID                string                                 `json:"lastRunId,omitempty"`
	OwnerID                  int64                                  `json:"ownerId"`
	Workflow                 domain.WorkflowDTO                     `json:"workflow"`
	Memory                   []domain.MemoryEntry                   `json:"memory"`
	LastRun                  *domain.RunDTO                         `json:"lastRun,omitempty"`
	Runs                     []domain.RunDTO                        `json:"runs,omitempty"`
}

type VideoBatchRecord struct {
	BrowserOwner int64                `json:"browserOwner,omitempty"`
	Batch        domain.VideoBatchDTO `json:"batch"`
	Fingerprints map[string]string    `json:"fingerprints"`
}

// Keep the implementation files readable while the app package migrates to the
// exported contract. This alias is local to this package; callers use WorkflowFile.
type workflowFile = WorkflowFile

type Repository interface {
	List(context.Context) ([]WorkflowFile, error)
	Load(context.Context, string) (WorkflowFile, error)
	Store(context.Context, WorkflowFile) error
}

type DefinitionRepository interface {
	LoadDefinition(context.Context, string) (WorkflowFile, error)
	StoreDefinition(context.Context, WorkflowFile) error
	Summaries(context.Context) ([]domain.WorkflowListItem, error)
	LoadRun(context.Context, string, string) (domain.RunDTO, error)
}

// Trash operations preserve the definition and all run archives. Normal reads
// and writes never expose or overwrite a trashed definition.
type TrashRepository interface {
	LoadIncludingTrash(context.Context, string) (WorkflowFile, error)
	TrashedSummaries(context.Context) ([]domain.TrashedWorkflow, error)
	SetTrashed(context.Context, string, string) error
}

const MaxRunHistory = 10
const maxRunHistory = MaxRunHistory

var (
	ErrNotFound    = domain.ErrNotFound
	ErrRunNotFound = domain.ErrRunNotFound
)

type WorkflowDTO = domain.WorkflowDTO
type MemoryEntry = domain.MemoryEntry
type RunDTO = domain.RunDTO
type RunSummaryDTO = domain.RunSummaryDTO
type WorkflowListItem = domain.WorkflowListItem
type TemplateDTO = domain.TemplateDTO
type TemplateReq = domain.TemplateReq

var (
	ErrInvalidTemplate  = domain.ErrInvalidTemplate
	ErrTemplateNotFound = domain.ErrTemplateNotFound
)

func modelOwner(ownerIDs []int64) int64 {
	if len(ownerIDs) > 0 && ownerIDs[0] > 0 {
		return ownerIDs[0]
	}
	return 1
}

func randHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return hex.EncodeToString(make([]byte, n))
	}
	return hex.EncodeToString(b)
}
