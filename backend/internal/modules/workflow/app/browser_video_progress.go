package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"math"
)

func validBrowserPercent(percent *float64) bool {
	return percent != nil && !math.IsNaN(*percent) && !math.IsInf(*percent, 0) && *percent >= 0 && *percent <= 100
}

func browserVideoProgress(phase string, percent *float64) *contract.VideoProgressDTO {
	if phase == "prepared" || phase == "verified" {
		label:="本项已准备，等待整批核对";if phase=="verified"{label="本项已核对，等待整批发送"}
		return &contract.VideoProgressDTO{Phase:phase,Kind:"indeterminate",Label:label}
	}
	if phase == "done" {
		return contract.VideoStage(phase)
	}
	if phase == "generating" && validBrowserPercent(percent) {
		return &contract.VideoProgressDTO{Phase: phase, Kind: "browser", Progress: *percent}
	}
	if contract.VideoStage(phase) != nil {
		// Preparation, queueing and result transfer are not render percentages.
		return &contract.VideoProgressDTO{Phase: phase, Kind: "indeterminate"}
	}
	return nil
}
