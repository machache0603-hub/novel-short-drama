// Package publicresponse projects workflow responses for user-facing endpoints.
// Private DTOs are copied before changing diagnostic fields; admin usage records
// and persisted errors retain the original information for investigation.
package publicresponse

import (
	"errors"
	"maps"
	"net/http"
	"slices"
	"strings"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/publicerr"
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

func logs(values []domain.LogEntry) []domain.LogEntry {
	out := slices.Clone(values)
	for i := range out {
		if out[i].Level == "error" || out[i].Level == "warn" || out[i].Level == "warning" {
			out[i].Message = publicerr.Generation(out[i].Message)
		} else if strings.Contains(out[i].Message, "接入 ") {
			out[i].Message = "本站任务开始执行。"
		}
	}
	return out
}

func run(value domain.RunDTO) domain.RunDTO {
	value.States, value.Logs = states(value.States), logs(value.Logs)
	return value
}

func node(value domain.NodeDTO) domain.NodeDTO {
	if value.ImageGeneration != nil {
		generation := *value.ImageGeneration
		generation.Error = publicerr.Generation(generation.Error)
		if generation.Notice != "" {
			generation.Notice = "本站正在处理此任务，请稍后查看状态。"
		}
		value.ImageGeneration = &generation
	}
	value.ResultHistory = slices.Clone(value.ResultHistory)
	for i := range value.ResultHistory {
		value.ResultHistory[i].State = state(value.ResultHistory[i].State)
	}
	return value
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
	return value
}

func RunUpdate(value domain.RunUpdateDTO) domain.RunUpdateDTO {
	value.States, value.Logs = states(value.States), logs(value.Logs)
	return value
}

func model(value domain.VideoModelDTO) domain.VideoModelDTO {
	if value.ConfigError != "" {
		value.ConfigError = publicerr.Model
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
