// Package minimaxh3 实现 AutoDL ComfyUI 的 MiniMax H3 视频驱动。
package minimaxh3

import "encoding/json"

const Protocol = "autodl-minimax-h3"
const TextWorkflow = "minimax_h3_lightx2v_no_pic"
const OmniWorkflow = "minimax_h3_lightx2v_v5"
const FramesWorkflow = "minimax_h3_lightx2v"

type submitRequest struct {
	Seed       *int64 `json:"seed,omitempty"`
	FirstFrame string `json:"first_frame,omitempty"`
	LastFrame  string `json:"last_frame,omitempty"`
	RefImage0  string `json:"ref_image_0,omitempty"`
	RefImage1  string `json:"ref_image_1,omitempty"`
	RefImage2  string `json:"ref_image_2,omitempty"`
	RefImage3  string `json:"ref_image_3,omitempty"`
	RefImage4  string `json:"ref_image_4,omitempty"`
	RefImage5  string `json:"ref_image_5,omitempty"`
	RefImage6  string `json:"ref_image_6,omitempty"`
	RefImage7  string `json:"ref_image_7,omitempty"`
	RefImage8  string `json:"ref_image_8,omitempty"`
	Prompt     string `json:"prompt"`
	Duration   int    `json:"duration,omitempty"`
	Resolution string `json:"resolution,omitempty"`
}

type taskResult struct {
	TaskID  string            `json:"task_id"`
	Status  string            `json:"status"`
	Results []json.RawMessage `json:"results"`
}

type apiResponse struct {
	Code string     `json:"code"`
	Data taskResult `json:"data"`
}

type outputResult struct {
	URL        string `json:"url"`
	Type       string `json:"type"`
	FileType   string `json:"file_type"`
	OutputType string `json:"output_type"`
}
