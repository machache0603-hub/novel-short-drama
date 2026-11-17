// Package publicresponse projects workflow responses for user-facing endpoints.
// Private DTOs are copied before changing diagnostic fields; admin usage records
// and persisted errors retain the original information for investigation.
package publicresponse

import (
	"errors"
	"maps"
	"net/http"
	"slices"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/publicerr"
	"backend/internal/pkg/rating"
	"backend/internal/pkg/response"
)

func Error(w http.ResponseWriter, err error) {
	var business *errs.Error
	if errors.As(err, &business) {
		copy := *business
		copy.Message = publicerr.API(copy.Code, copy.Message)
		response.Error(w, &copy)
		return
	}
	response.Error(w, errs.Internal(10000, publicerr.Generation(err.Error())))
}

func state(value domain.NodeRunDTO) domain.NodeRunDTO {
	value.Usage = publicUsage(value.Usage)
	if value.Status != "failed" || value.VideoProgress == nil || value.VideoProgress.Phase != "canvas_failed" || !value.CanvasFailure.Valid() {
		value.CanvasFailure = nil
	} else {
		value.CanvasFailure = value.CanvasFailure.Clone()
	}
	value.ErrorCode = publicerr.ImageCode(value.Error, 0)
	value.Error = publicerr.Generation(value.Error)
	return value
}

func states(values map[string]domain.NodeRunDTO) map[string]domain.NodeRunDTO {
	out := maps.Clone(values)
	for id, value := range out {
		out[id] = state(value)
	}
	return out
}

func run(value domain.RunDTO) domain.RunDTO {
	value.AcceptedBilling, value.FrozenExecution = nil, nil
	value.States, value.Logs = states(value.States), []domain.LogEntry{}
	return value
}

func imageGeneration(value *domain.ImageGenerationDTO) *domain.ImageGenerationDTO {
	if value == nil {
		return nil
	}
	generation := *value
	generation.Usage = publicUsage(value.Usage)
	generation.ErrorCode = publicerr.ImageCode(generation.Error, 0)
	if generation.Error != "" {
		generation.Error = publicerr.ImagePublicMessage(generation.Error, generation.ErrorCode)
	}
	generation.NoticeCode = publicerr.ImageCode(generation.Notice, 0)
	if generation.Notice != "" {
		generation.Notice = publicerr.ImageMessage(generation.NoticeCode)
	}
	return &generation
}

func publicUsage(value *meter.Usage) *meter.Usage {
	if value == nil {
		return nil
	}
	copy := *value
	copy.Billing = rating.PublicSettlement(value.Billing)
	copy.TaskID, copy.CostCurrency = "", ""
	return &copy
}

func node(value domain.NodeDTO) domain.NodeDTO {
	value.ImageGeneration = imageGeneration(value.ImageGeneration)
	value.ResultHistory = slices.Clone(value.ResultHistory)
	for i := range value.ResultHistory {
		value.ResultHistory[i].State = state(value.ResultHistory[i].State)
	}
	return value
}

// ImageError keeps the existing HTTP/business status, and supplies a closed
// presentation code before the generic sanitizer loses diagnostic specificity.
func ImageError(w http.ResponseWriter, err error) {
	var business *errs.Error
	copy := *errs.Internal(10000, "")
	if errors.As(err, &business) {
		copy = *business
	}
	code := publicerr.ImageCode(err.Error(), copy.Code)
	copy.Message = publicerr.ImagePublicMessage(copy.Message, code)
	response.ErrorData(w, &copy, struct {
		ErrorCode string `json:"errorCode"`
	}{code})
}

func Detail(value domain.WorkflowDetail) domain.WorkflowDetail {
	value.Workflow.Nodes = slices.Clone(value.Workflow.Nodes)
	for i := range value.Workflow.Nodes {
		value.Workflow.Nodes[i] = node(value.Workflow.Nodes[i])
	}
	if value.LastRun != nil {
		last := run(*value.LastRun)
		value.LastRun = &last
	}
	value.VideoRuns = slices.Clone(value.VideoRuns)
	for i := range value.VideoRuns {
		value.VideoRuns[i] = run(value.VideoRuns[i])
	}
	return value
}

func RunUpdate(value domain.RunUpdateDTO) domain.RunUpdateDTO {
	value.LogOffset = 0
	value.States, value.Logs = states(value.States), []domain.LogEntry{}
	return value
}

// 平台、管理分组模型的上游接口地址只在服务端使用；用户自建模型保留本人填写的地址。
func model(value domain.VideoModelDTO) domain.VideoModelDTO {
	if value.ConfigError != "" {
		value.ConfigError = publicerr.Model
	}
	if value.Source != "user" {
		value.Base = ""
	}
	return value
}

func textModel(value domain.ModelDTO) domain.ModelDTO {
	if value.Source != "user" {
		value.Base = ""
	}
	return value
}

func OK(w http.ResponseWriter, data any) {
	switch value := data.(type) {
	case domain.WorkflowDetail:
		data = Detail(value)
	case domain.NodeDTO:
		data = node(value)
	case domain.RunDTO:
		data = run(value)
	case domain.RunUpdateDTO:
		data = RunUpdate(value)
	case map[string]domain.NodeRunDTO:
		data = states(value)
	case []domain.RunDTO:
		out := slices.Clone(value)
		for i := range out {
			out[i] = run(out[i])
		}
		data = out
	case []domain.NodeImageStateDTO:
		out := slices.Clone(value)
		for i := range out {
			out[i].ImageGeneration = imageGeneration(out[i].ImageGeneration)
		}
		data = out
	case domain.NodeImageResultDTO:
		value.ImageGeneration = imageGeneration(value.ImageGeneration)
		data = value
	case domain.ModelDTO:
		data = textModel(value)
	case []domain.ModelDTO:
		out := slices.Clone(value)
		for i := range out {
			out[i] = textModel(out[i])
		}
		data = out
	case domain.VideoModelDTO:
		data = model(value)
	case domain.VideoModelsResp:
		value.List = slices.Clone(value.List)
		for i := range value.List {
			value.List[i] = model(value.List[i])
		}
		data = value
	}
	response.OK(w, data)
}
