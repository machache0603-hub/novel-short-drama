package app

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/ctxutil"
)

func TestCanvasReferenceContinuationIsExplicitAndKeepsOriginalUploadGrant(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, worker, token, _, id, _ := canvasReferenceFixtureFor(t, runtime, false)
			cp := canvasReferenceIntent(t, s, worker, token, id)
			if permit, err := s.PermitCanvasVideo(worker, token, id, "reference:own"); err != nil || !permit["allowed"] {
				t.Fatal(permit, err)
			}
			d := &domain.CanvasVideoDiagnostic{Stage: "reference_upload", ReferenceIndex: canvasDiagnosticHTTP(0), UploadState: "sdk_error", UploadCode: canvasDiagnosticCode(1000004)}
			cp.Phase = "review"
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "reference_upload_unknown", Checkpoint: cp, Diagnostic: d}); err != nil {
				t.Fatal(err)
			}
			before, _ := s.CanvasVideoJob(worker, token, id)
			beforeState, _ := s.canvasVideos.Load(testWorkflowContext(), 1)
			original := beforeState.Jobs[canvasJobIndex(beforeState, id, "")]
			if before.ReferenceRecovery != 0 {
				t.Fatal("continuation without owner action")
			}
			if work, err := s.ClaimCanvasVideo(worker, token); err != nil || work != nil {
				t.Fatal(work, err)
			}
			if err := s.ResumeCanvasVideo(ctxutil.WithReadOnly(testWorkflowContext(), true), id); err == nil {
				t.Fatal("read-only view resumed upload")
			}
			if err := s.ResumeCanvasVideo(ctxutil.WithCurrentUser(testWorkflowContext(), ctxutil.User{ID: 2, Role: "user"}), id); err == nil {
				t.Fatal("another owner resumed upload")
			}
			if after, _ := s.CanvasVideoJob(worker, token, id); after.ReferenceRecovery != 0 {
				t.Fatal("read-only view issued permission")
			}
			for revision := uint64(1); revision <= 2; revision++ {
				if err := s.ResumeCanvasVideo(testWorkflowContext(), id); err != nil {
					t.Fatal(err)
				}
				if err := s.ResumeCanvasVideo(testWorkflowContext(), id); err == nil {
					t.Fatal("running task resumed twice")
				}
				after, _ := s.CanvasVideoJob(worker, token, id)
				afterState, _ := s.canvasVideos.Load(testWorkflowContext(), 1)
				persisted := afterState.Jobs[canvasJobIndex(afterState, id, "")]
				if after.ReferenceRecovery != revision || after.Attempt != before.Attempt || after.SessionID != before.SessionID || !reflect.DeepEqual(after.Checkpoint, before.Checkpoint) || !reflect.DeepEqual(persisted.WriteGrants, original.WriteGrants) || persisted.BillingPolicy != original.BillingPolicy || !reflect.DeepEqual(afterState.Sessions, beforeState.Sessions) {
					t.Fatal("continuation changed original identity or grant", after)
				}
				if permit, err := s.PermitCanvasVideo(worker, token, id, "reference:own"); err != nil || permit["allowed"] {
					t.Fatal("duplicate SDK upload allowed", permit, err)
				}
				if work, err := s.ClaimCanvasVideo(worker, token); err != nil || work == nil || work.ReferenceRecovery != revision {
					t.Fatal("worker lost manual continuation", work, err)
				}
				if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "reference_upload_unknown", Checkpoint: cp, Diagnostic: d}); err != nil {
					t.Fatal(err)
				}
			}
			// A verified receipt can advance only the original intent; no rollback.
			if err := s.ResumeCanvasVideo(testWorkflowContext(), id); err != nil {
				t.Fatal(err)
			}
			cp.Phase = "preparing"
			cp.References[0].Phase, cp.References[0].URI, cp.References[0].Width, cp.References[0].Height, cp.References[0].Format = "uploaded", "tos-cn-fixture/original", 4, 3, "png"
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err != nil {
				t.Fatal("original receipt could not be saved", err)
			}
			cp.References[0].Phase = "intent"
			if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Checkpoint: cp}); err == nil {
				t.Fatal("receipt regressed to upload intent")
			}
		})
	}
}

func TestCanvasReferenceContinuationRequiresAnOriginalUnsubmittedUpload(t *testing.T) {
	j := domain.CanvasVideoJob{Reason: "reference_upload_unknown", WriteGrants: map[string]bool{"reference:own": true}, Checkpoint: &domain.CanvasVideoCheckpoint{Stage: "workspace_ready", Submission: "none", References: []domain.CanvasVideoReferenceCheckpoint{{AssetID: "own", Phase: "intent"}}}}
	if !canvasReferenceContinuable(j) {
		t.Fatal("original upload not continuable")
	}
	for _, mutate := range []func(*domain.CanvasVideoJob){
		func(j *domain.CanvasVideoJob) { j.Reason = "submission_unknown" },
		func(j *domain.CanvasVideoJob) { j.Checkpoint.Stage = "node_ready" },
		func(j *domain.CanvasVideoJob) { j.Checkpoint.ItemID = "existing-node" },
		func(j *domain.CanvasVideoJob) { j.Checkpoint.Submission = "accepted" },
		func(j *domain.CanvasVideoJob) { j.WriteGrants["exec_intent"] = true },
		func(j *domain.CanvasVideoJob) { delete(j.WriteGrants, "reference:own") },
		func(j *domain.CanvasVideoJob) { j.Checkpoint.References[0].Phase = "uploaded" },
	} {
		copy := j
		copy.Checkpoint = cloneCanvasCheckpoint(j.Checkpoint)
		copy.WriteGrants = map[string]bool{"reference:own": true}
		mutate(&copy)
		if canvasReferenceContinuable(copy) {
			t.Fatal("new upload or generation permission issued", copy)
		}
	}
}

func TestCanvasUploadDiagnosticIsClosedClonedAndProjectedWithoutRawData(t *testing.T) {
	d := &domain.CanvasVideoDiagnostic{Stage: "reference_upload", ReferenceIndex: canvasDiagnosticHTTP(0), UploadState: "sdk_error", UploadCode: canvasDiagnosticCode(1000004)}
	if !d.Valid() {
		t.Fatal("valid upload diagnostic rejected")
	}
	cloned := d.Clone()
	*d.ReferenceIndex = 9
	*d.UploadCode = 1
	if *cloned.ReferenceIndex != 0 || *cloned.UploadCode != 1000004 {
		t.Fatal("diagnostic aliases input")
	}
	j := domain.CanvasVideoJob{Phase: "review", Reason: "reference_upload_unknown", Diagnostic: cloned, References: []domain.CanvasVideoReference{{Name: "原参考.png", Mime: "image/png"}}}
	label := canvasJobProgress(j).Label
	if !strings.Contains(label, "第 1 份参考素材「原参考.png」") || !strings.Contains(label, "上传 SDK 返回错误") || !strings.Contains(label, "1000004") {
		t.Fatal(label)
	}
	cloned.UploadState = "receipt_unavailable"
	if !strings.Contains(canvasJobProgress(j).Label, "无法恢复时请结束本站等待后重新发送") {
		t.Fatal(canvasJobProgress(j))
	}
	for _, mutate := range []func(*domain.CanvasVideoDiagnostic){
		func(d *domain.CanvasVideoDiagnostic) { d.Stage = "generation_poll" },
		func(d *domain.CanvasVideoDiagnostic) { d.UploadState = "raw secret response" },
		func(d *domain.CanvasVideoDiagnostic) { d.ReferenceIndex = canvasDiagnosticHTTP(11) },
		func(d *domain.CanvasVideoDiagnostic) { d.ReferenceIndex = canvasDiagnosticHTTP(-1) },
		func(d *domain.CanvasVideoDiagnostic) { d.UploadCode = canvasDiagnosticCode(9007199254740992) },
	} {
		bad := cloned.Clone()
		mutate(bad)
		if bad.Valid() {
			t.Fatal("unsafe diagnostic accepted", bad)
		}
	}
	encoded, _ := json.Marshal(cloned)
	if strings.Contains(string(encoded), "secret") || strings.Contains(canvasUsageDiagnosticText(cloned), "secret") {
		t.Fatal("raw data leaked")
	}
}
