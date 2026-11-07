package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"fmt"
	"time"
)

func validBrowserDelivery(d *domain.BrowserVideoDelivery) bool {
	if d == nil {
		return true
	}
	return (d.Stage == "download" || d.Stage == "verify" || d.Stage == "upload") && d.ReceivedBytes >= 0 && d.ReceivedBytes <= 200<<20 && d.TotalBytes >= 0 && d.TotalBytes <= 200<<20 && (d.TotalBytes == 0 || d.ReceivedBytes <= d.TotalBytes)
}

func browserDeliveryLabel(j domain.BrowserVideoJob) string {
	d := j.Delivery
	if d == nil {
		return "正在下载并回传成片"
	}
	label := map[string]string{"download": "正在下载成片", "verify": "正在校验成片", "upload": "正在回传成片"}[d.Stage]
	if d.Stage == "download" && d.ReceivedBytes > 0 {
		label += fmt.Sprintf("（%.1f MB", float64(d.ReceivedBytes)/(1<<20))
		if d.TotalBytes > 0 {
			label += fmt.Sprintf(" / %.1f MB", float64(d.TotalBytes)/(1<<20))
		}
		label += "）"
	}
	return label
}

// Missing worker receipts pause waiting, never fail or regenerate an existing
// video. A late authenticated result for the same task can still be saved.
func pauseStaleBrowserDelivery(j *domain.BrowserVideoJob, now time.Time) bool {
	if j.Phase != "downloading" || j.Run.States == nil {
		return false
	}
	var stamp string
	limit := 25 * time.Minute // legacy workers have no transfer heartbeat
	if j.Delivery != nil {
		stamp, limit = j.Delivery.UpdatedAt, 3*time.Minute
	} else {
		stamp = j.DeliveryStartedAt
		if stamp == "" && j.UsageRecord != nil {
			// Old workers re-reported accepted/downloading after a timeout. Use
			// their first durable download checkpoint, not a renewed heartbeat.
			for _, event := range j.UsageRecord.Events {
				if event.Message == "下载并回传视频" || event.Message == "正在下载并回传成片" {
					stamp = event.Time
					break
				}
			}
			if stamp == "" && j.UsageRecord.Progress != nil {
				stamp = j.UsageRecord.Progress.UpdatedAt
			}
		}
	}
	last, err := time.Parse(time.RFC3339Nano, stamp)
	if err != nil || now.Sub(last) < limit {
		return false
	}
	j.Phase, j.ErrorCode, j.Preparation = "attention", "download_timeout", nil
	j.Revision++
	st := j.Run.States[j.NodeID]
	st.Error = browserMessages[j.ErrorCode]
	st.VideoProgress = &contract.VideoProgressDTO{Phase: "browser_download_timeout", Kind: "indeterminate", Label: st.Error}
	j.Run.States[j.NodeID] = st
	return true
}

func browserResultReady(j domain.BrowserVideoJob) bool {
	if j.Phase == "downloading" || j.Phase == "saving" || j.Phase == "done" {
		return true
	}
	return j.Phase == "attention" && j.SubmissionStarted && j.SessionURL != "" && (j.ErrorCode == "download" || j.ErrorCode == "download_timeout" || j.ErrorCode == "download_permission")
}
