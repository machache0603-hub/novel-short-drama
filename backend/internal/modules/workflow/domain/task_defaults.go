package domain

import "backend/internal/pkg/errs"

var ErrTaskDefaultsConflict = errs.Conflict(60029, "模板设置已在其他页面修改，请重新加载后再保存")
var ErrInvalidTaskDefaults = errs.InvalidParam(60030, "模板设置无效，请检查任务类型、文本长度和参数")

// Templates contain creation defaults only, never assets, graph IDs or results.
type TaskDefaultsDTO struct {
	Revision int64                     `json:"revision"`
	Items    map[string]TaskDefaultDTO `json:"items"`
}

type TaskDefaultDTO struct {
	Enabled      bool                  `json:"enabled"`
	Title        string                `json:"title,omitempty"`
	Prompt       string                `json:"prompt"`
	Model        string                `json:"model,omitempty"`
	Image        *ImageTaskDefaultsDTO `json:"image,omitempty"`
	Video        *VideoTaskDefaultsDTO `json:"video,omitempty"`
	ImagePresets []ImageTaskPresetDTO  `json:"imagePresets,omitempty"`
}

// 图片分类只保存创建预设，不携带素材引用、节点 ID 或生成历史。
type ImageTaskPresetDTO struct {
	ID     string                `json:"id"`
	Name   string                `json:"name"`
	Title  string                `json:"title,omitempty"`
	Prompt string                `json:"prompt"`
	Model  string                `json:"model,omitempty"`
	Image  *ImageTaskDefaultsDTO `json:"image,omitempty"`
}

type ImageTaskDefaultsDTO struct {
	AspectRatio string `json:"aspectRatio,omitempty"`
	Resolution  string `json:"resolution,omitempty"`
	Quality     string `json:"quality,omitempty"`
}

type VideoTaskDefaultsDTO struct {
	Mode           string `json:"mode,omitempty"`
	DurationSec    int    `json:"durationSec,omitempty"`
	AspectRatio    string `json:"aspectRatio,omitempty"`
	Resolution     string `json:"resolution,omitempty"`
	Seed           *int64 `json:"seed,omitempty"`
	GenerateAudio  *bool  `json:"generateAudio,omitempty"`
	CameraMovement string `json:"cameraMovement,omitempty"`
}
