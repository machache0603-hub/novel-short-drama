// Package contract 定义任务执行所需的内部 DTO，不依赖工作流存储、HTTP 或运行状态。
package contract

import (
	"context"
)

type AttachmentDTO struct{ Name, Kind string }
type MediaInputDTO struct {
	ReferenceIndex int // Canvas protocol preserves mixed media selection order.
	URL            string
	AssetID        string
	SHA256         string // Browser jobs pin the bytes authorized at submission time.
	MD5            string // Canvas references keep validated metadata, not buffers.
	Size           int64
	Width, Height  int
	Name, Mime     string
	Data           []byte
}
type VideoParamsDTO struct {
	GenerateAudio                       *bool
	CameraMovement                      string
	Mode                                string
	Seed                                *int64
	FirstFrameAssetID, LastFrameAssetID string
	DurationSec                         int
	AspectRatio, Resolution             string
}

// VideoModeDTO 是驱动支持的完整参数范围，不含服务商凭据。
type VideoModeDTO struct {
	DurationOptions []int    `json:"durationOptions,omitempty"`
	DurationDefault int      `json:"durationDefault,omitempty"`
	GenerateAudio   bool     `json:"generateAudio,omitempty"`
	CameraMovements []string `json:"cameraMovements,omitempty"`
	DurationMin     int      `json:"durationMin,omitempty"`
	VideoMax        int      `json:"videoMax,omitempty"`
	AudioMax        int      `json:"audioMax,omitempty"`
	TotalMediaMax   int      `json:"totalMediaMax,omitempty"`
	AspectRatios    []string `json:"aspectRatios,omitempty"`
	ID              string   `json:"id"`
	Name            string   `json:"name"`
	Workflow        string   `json:"workflow"`
	DurationMax     int      `json:"durationMax"`
	PromptMax       int      `json:"promptMax"`
	ImageMin        int      `json:"imageMin"`
	ImageMax        int      `json:"imageMax"`
	Resolutions     []string `json:"resolutions"`
	Seed            bool     `json:"seed"`
}

// VideoRequestDTO / VideoMediaDTO 由视频任务与独立厂商驱动共用，避免子包反向依赖。
type VideoRequestDTO struct {
	Prompt                 string
	Images, Audios, Videos []MediaInputDTO
	Params                 VideoParamsDTO
}

// ImageReferenceDTO and ImageRequestDTO are the protocol-neutral image task
// contract. Each upstream driver owns its wire format and converts this DTO
// independently.
type ImageReferenceDTO struct {
	Name, Mime string
	Data       []byte
}

type ImageRequestDTO struct {
	ReferenceLimits                        *EffectiveImageReferenceLimits `json:"-"`
	Prompt, Model, AspectRatio, Resolution string
	Quality                                string
	References                             []ImageReferenceDTO
}

// ImageCapabilitiesDTO describes selectable site parameters without credentials.
// Empty qualities means the upstream determines quality and no field is sent.
type ImageCapabilitiesDTO struct {
	ReferenceLimits          *ImageReferenceBounds `json:"referenceLimits,omitempty"`
	AspectRatiosByResolution map[string][]string   `json:"aspectRatiosByResolution,omitempty"`
	Resolutions              []string              `json:"resolutions"`
	AspectRatios             []string              `json:"aspectRatios"`
	Qualities                []string              `json:"qualities"`
	MaxReferences            int                   `json:"maxReferences"`
	DefaultResolution        string                `json:"defaultResolution"`
	DefaultQuality           string                `json:"defaultQuality,omitempty"`
	Note                     string                `json:"note,omitempty"`
}

type ImageMediaDTO struct {
	Name, Mime string
	Data       []byte
	Delivery   *ImageDeliverySource
}

type ImageGenerator interface {
	Generate(context.Context, ImageRequestDTO) (ImageMediaDTO, error)
}

func ValidateImageReferenceSizes(refs []ImageReferenceDTO, limits ...EffectiveImageReferenceLimits) error {
	selected := DefaultImageReferenceLimits(DefaultImageReferenceCount, false)
	if len(limits) > 0 {
		selected = limits[0]
	}
	total := int64(0)
	for _, ref := range refs {
		total += int64(len(ref.Data))
		if err := selected.ImageReferenceBounds.Validate(len(refs), int64(len(ref.Data)), total); err != nil {
			return err
		}
	}
	return nil
}

func (r ImageRequestDTO) Limits(modelMaximum int, asynchronous bool) EffectiveImageReferenceLimits {
	if r.ReferenceLimits != nil {
		return *r.ReferenceLimits
	}
	return DefaultImageReferenceLimits(modelMaximum, asynchronous)
}

type VideoMediaDTO struct {
	Name, Mime string
	Data       []byte
}

// RequestDTO 由调度层准备的只读快照；Input 为上游原文或视频块独立编辑的内容。
type RequestDTO struct {
	Title, RunID                string
	Instructions, Prompt, Input string
	ReferenceText               string // 本任务附件与角色资料，不属于连线输入
	HasUpstream                 bool   // 空上游输出也不可回落本任务旧输入或提示词
	IO                          bool   // 兼容历史视频节点的附件处理标志
	Attachments                 []AttachmentDTO
	Images, Audios, Videos      []MediaInputDTO
	Video                       VideoParamsDTO
	BrowserPrompt               *BrowserPromptDTO
}

// BrowserPromptDTO retains authenticated reference positions before the legacy
// provider text is flattened. Opaque markers exist only inside request assembly.
type BrowserPromptDTO struct {
	Instructions, Prompt, Input string
	Assets                      map[string]string
}

type LogDTO struct{ Level, Message string }
type ResultDTO struct {
	CanvasNodes                       []CanvasNodeDTO
	VideoSnapshot                     *VideoSnapshotDTO
	Output, OutputAssetID, OutputMime string
	Tokens                            int
	Logs                              []LogDTO
}

// CanvasNodeDTO is a validated image plan; the application persists it and submits generation.
type CanvasNodeDTO struct {
	Role, Title, Prompt, Instructions, AspectRatio string
}

// VideoSnapshotDTO 保存交给生成器的请求快照，不含密钥或媒体字节。
type VideoSnapshotDTO struct {
	Prompt     string
	Params     VideoParamsDTO
	References []string
}

// MetadataDTO 由任务实现声明附件消费规则及开始执行日志。
type MetadataDTO struct {
	StartMessage                            string
	SkipAttachments, SkipImages, AllowAudio bool
}

type Service interface {
	Metadata(ctx context.Context, req RequestDTO) MetadataDTO
	Execute(ctx context.Context, req RequestDTO) (ResultDTO, error)
}
