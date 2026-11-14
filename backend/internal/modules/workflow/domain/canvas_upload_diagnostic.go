package domain

const canvasMaxSafeInteger = 9007199254740991

// Upload observations contain closed state and numeric data only. Revision is
// the existing owner's continuation permission, never an SDK identifier.
type CanvasUploadObservation struct {
	ReferenceIndex *int    `json:"referenceIndex"`
	Revision       *uint64 `json:"revision"`
	State          string  `json:"state"`
	Stage          string  `json:"stage,omitempty"`
	HTTPStatus     *int    `json:"httpStatus,omitempty"`
	Code           *int64  `json:"code,omitempty"`
	Error          string  `json:"error,omitempty"`
	SDKStatus      *int    `json:"sdkStatus,omitempty"`
}

func canvasUploadStateValid(state string) bool {
	switch state {
	case "", "sdk_error", "sdk_rejected", "upload_auth", "upload_timeout", "upload_aborted", "receipt_shape", "receipt_dimensions", "receipt_unavailable", "journal_write_failed", "resume_requested", "resume_started", "resume_active", "resume_missing", "resume_completed", "resume_blocked", "resume_identity", "resume_unsupported", "resume_noop", "upload_completed":
		return true
	}
	return false
}

func canvasUploadStageValid(stage string) bool {
	switch stage {
	case "", "routing", "checksum", "prepare", "initialize", "transfer", "merge", "commit", "browser":
		return true
	}
	return false
}

func canvasUploadErrorValid(class string) bool {
	switch class {
	case "", "transport", "timeout", "authorization", "timestamp", "rate_limit", "server", "file_read", "result", "cancelled", "unknown":
		return true
	}
	return false
}

func (o *CanvasUploadObservation) Valid() bool {
	if o == nil || o.ReferenceIndex == nil || *o.ReferenceIndex < 0 || *o.ReferenceIndex > 10 || o.Revision == nil || *o.Revision > canvasMaxSafeInteger || o.State == "" || !canvasUploadStateValid(o.State) || !canvasUploadStageValid(o.Stage) || !canvasUploadErrorValid(o.Error) {
		return false
	}
	return (o.HTTPStatus == nil || *o.HTTPStatus >= 100 && *o.HTTPStatus <= 599) && (o.Code == nil || *o.Code >= -canvasMaxSafeInteger && *o.Code <= canvasMaxSafeInteger) && (o.SDKStatus == nil || *o.SDKStatus >= 0 && *o.SDKStatus <= 3)
}

func (o *CanvasUploadObservation) Failure() bool {
	return o != nil && o.State != "resume_requested" && o.State != "resume_started" && o.State != "resume_active" && o.State != "upload_completed"
}

func (o *CanvasUploadObservation) Clone() *CanvasUploadObservation {
	if o == nil {
		return nil
	}
	out := *o
	if o.ReferenceIndex != nil {
		v := *o.ReferenceIndex
		out.ReferenceIndex = &v
	}
	if o.Revision != nil {
		v := *o.Revision
		out.Revision = &v
	}
	if o.HTTPStatus != nil {
		v := *o.HTTPStatus
		out.HTTPStatus = &v
	}
	if o.Code != nil {
		v := *o.Code
		out.Code = &v
	}
	if o.SDKStatus != nil {
		v := *o.SDKStatus
		out.SDKStatus = &v
	}
	return &out
}

func (d *CanvasVideoDiagnostic) hasUploadFields() bool {
	return d.ReferenceIndex != nil || d.UploadState != "" || d.UploadCode != nil || d.UploadStage != "" || d.UploadError != "" || d.UploadRevision != nil || d.UploadSDKStatus != nil || d.UploadFirst != nil || d.UploadHistory != nil
}

func (d *CanvasVideoDiagnostic) validUploadFields() bool {
	if !canvasUploadStateValid(d.UploadState) || !canvasUploadStageValid(d.UploadStage) || !canvasUploadErrorValid(d.UploadError) || d.UploadRevision != nil && *d.UploadRevision > canvasMaxSafeInteger || d.UploadSDKStatus != nil && (*d.UploadSDKStatus < 0 || *d.UploadSDKStatus > 3) || len(d.UploadHistory) > 8 {
		return false
	}
	if d.UploadFirst != nil && (!d.UploadFirst.Valid() || !d.UploadFirst.Failure()) {
		return false
	}
	for i := range d.UploadHistory {
		if !d.UploadHistory[i].Valid() {
			return false
		}
	}
	return true
}

func (d *CanvasVideoDiagnostic) cloneUploadFields(out *CanvasVideoDiagnostic) {
	if d.UploadRevision != nil {
		v := *d.UploadRevision
		out.UploadRevision = &v
	}
	if d.UploadSDKStatus != nil {
		v := *d.UploadSDKStatus
		out.UploadSDKStatus = &v
	}
	out.UploadFirst = d.UploadFirst.Clone()
	if d.UploadHistory != nil {
		out.UploadHistory = make([]CanvasUploadObservation, len(d.UploadHistory))
		for i := range d.UploadHistory {
			out.UploadHistory[i] = *d.UploadHistory[i].Clone()
		}
	}
}
