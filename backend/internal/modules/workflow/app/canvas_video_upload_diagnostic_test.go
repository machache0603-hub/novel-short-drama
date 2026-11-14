package app

import (
	"encoding/json"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

func uploadRevision(value uint64) *uint64 { return &value }

func uploadObservation(revision uint64, state string, code int64) domain.CanvasUploadObservation {
	return domain.CanvasUploadObservation{ReferenceIndex: canvasDiagnosticHTTP(0), Revision: uploadRevision(revision), State: state, Code: canvasDiagnosticCode(code)}
}

func TestCanvasUploadDiagnosticEvidenceIsClosedBoundedAndDeepCloned(t *testing.T) {
	first := uploadObservation(0, "sdk_error", 4000)
	d := &domain.CanvasVideoDiagnostic{Stage: "reference_upload", ReferenceIndex: canvasDiagnosticHTTP(0), UploadState: "upload_timeout", UploadRevision: uploadRevision(1), UploadStage: "transfer", UploadError: "timeout", UploadSDKStatus: canvasDiagnosticHTTP(3), UploadFirst: &first, UploadHistory: []domain.CanvasUploadObservation{first, uploadObservation(1, "upload_timeout", 0)}}
	if !d.Valid() {
		t.Fatal("valid evidence rejected")
	}
	clone := d.Clone()
	*d.UploadFirst.Code = 1
	*d.UploadHistory[1].Revision = 2
	*d.UploadSDKStatus = 2
	if *clone.UploadFirst.Code != 4000 || *clone.UploadHistory[1].Revision != 1 || *clone.UploadSDKStatus != 3 {
		t.Fatal("evidence aliases original")
	}
	for _, mutate := range []func(*domain.CanvasVideoDiagnostic){
		func(d *domain.CanvasVideoDiagnostic) { d.UploadStage = "https://private/path" },
		func(d *domain.CanvasVideoDiagnostic) { d.UploadError = "Cookie=private" },
		func(d *domain.CanvasVideoDiagnostic) { d.UploadSDKStatus = canvasDiagnosticHTTP(4) },
		func(d *domain.CanvasVideoDiagnostic) { d.UploadRevision = uploadRevision(9007199254740992) },
		func(d *domain.CanvasVideoDiagnostic) { d.UploadFirst.State = "upload_completed" },
		func(d *domain.CanvasVideoDiagnostic) { d.UploadHistory[0].HTTPStatus = canvasDiagnosticHTTP(0) },
		func(d *domain.CanvasVideoDiagnostic) { d.UploadHistory[0].Revision = nil },
		func(d *domain.CanvasVideoDiagnostic) { d.UploadHistory = make([]domain.CanvasUploadObservation, 9) },
		func(d *domain.CanvasVideoDiagnostic) { d.Stage = "generation_poll" },
	} {
		bad := clone.Clone()
		mutate(bad)
		if bad.Valid() {
			t.Fatal("unsafe evidence accepted", bad)
		}
	}
}

func TestCanvasUploadEvidenceStaysWithOriginalPermissionAndFirstFailure(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, worker, token, _, id, _ := canvasReferenceFixtureFor(t, runtime, false)
			cp := canvasReferenceIntent(t, s, worker, token, id)
			if permit, err := s.PermitCanvasVideo(worker, token, id, "reference:own"); err != nil || !permit["allowed"] {
				t.Fatal(permit, err)
			}
			first := uploadObservation(0, "sdk_error", 4000)
			first.Stage = "prepare"
			first.HTTPStatus = canvasDiagnosticHTTP(503)
			first.Error = "server"
			d := &domain.CanvasVideoDiagnostic{Stage: "reference_upload", ReferenceIndex: canvasDiagnosticHTTP(0), UploadState: "sdk_error", UploadCode: canvasDiagnosticCode(4000), UploadStage: "prepare", UploadError: "server", HTTPStatus: canvasDiagnosticHTTP(503), UploadRevision: uploadRevision(0), UploadFirst: &first, UploadHistory: []domain.CanvasUploadObservation{first}}
			cp.Phase = "review"
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "reference_upload_unknown", Checkpoint: cp, Diagnostic: d}); err != nil {
				t.Fatal(err)
			}
			if err := s.ResumeCanvasVideo(testWorkflowContext(), id); err != nil {
				t.Fatal(err)
			}
			continued := &domain.CanvasVideoDiagnostic{Stage: "reference_upload", ReferenceIndex: canvasDiagnosticHTTP(0), UploadState: "upload_timeout", UploadError: "timeout", UploadRevision: uploadRevision(1), UploadHistory: []domain.CanvasUploadObservation{uploadObservation(1, "resume_started", 0), uploadObservation(1, "upload_timeout", 0)}}
			for _, mutate := range []func(*domain.CanvasVideoDiagnostic){
				func(d *domain.CanvasVideoDiagnostic) { d.UploadRevision = uploadRevision(2) },
				func(d *domain.CanvasVideoDiagnostic) { d.UploadHistory[0].Revision = uploadRevision(2) },
				func(d *domain.CanvasVideoDiagnostic) { d.UploadHistory[0].ReferenceIndex = canvasDiagnosticHTTP(10) },
			} {
				bad := continued.Clone()
				mutate(bad)
				if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "reference_upload_unknown", Checkpoint: cp, Diagnostic: bad}); err == nil {
					t.Fatal("unrelated reference or future permission accepted")
				}
			}
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "reference_upload_unknown", Checkpoint: cp, Diagnostic: continued}); err != nil {
				t.Fatal(err)
			}
			job, err := s.CanvasVideoJob(worker, token, id)
			if err != nil {
				t.Fatal(err)
			}
			if job.Diagnostic.UploadFirst == nil || *job.Diagnostic.UploadFirst.Code != 4000 || len(job.Diagnostic.UploadHistory) != 3 || job.ReferenceRecovery != 1 || job.Checkpoint.Stage != "workspace_ready" || job.Submission != "none" {
				t.Fatal("original upload evidence or budget changed", job)
			}
			state, _ := s.canvasVideos.Load(testWorkflowContext(), 1)
			original := state.Jobs[canvasJobIndex(state, id, "")]
			if original.WriteGrants["exec_intent"] {
				t.Fatal("diagnostics issued video generation permission")
			}
			label := canvasJobProgress(original).Label
			if !strings.Contains(label, "首次第 1 份素材上传错误码：4000") || !strings.Contains(label, "超时") {
				t.Fatal(label)
			}
			body, _ := json.Marshal(original.UsageRecord)
			if !strings.Contains(string(body), "4000") || !strings.Contains(string(body), "upload_timeout") {
				t.Fatal("audit lost first failure")
			}
		})
	}
}

func TestCanvasUploadHistoryMergePreservesFirstAndDoesNotAliasOrGrowWithoutBound(t *testing.T) {
	first := uploadObservation(0, "sdk_error", 4000)
	d := &domain.CanvasVideoDiagnostic{Stage: "reference_upload", UploadFirst: &first, UploadHistory: []domain.CanvasUploadObservation{first}}
	for revision := uint64(1); revision <= 12; revision++ {
		replacement := uploadObservation(0, "sdk_error", 9)
		d = canvasMergeUploadDiagnostic(d, &domain.CanvasVideoDiagnostic{Stage: "reference_upload", UploadFirst: &replacement, UploadHistory: []domain.CanvasUploadObservation{uploadObservation(revision, "upload_timeout", 0)}})
	}
	if len(d.UploadHistory) != 8 || *d.UploadFirst.Code != 4000 || *d.UploadHistory[7].Revision != 12 {
		t.Fatal(d)
	}
	clone := canvasMergeUploadDiagnostic(d, d)
	*clone.UploadHistory[0].Code = 99
	if *d.UploadHistory[0].Code == 99 {
		t.Fatal("merged history aliases old audit")
	}
}
