package app

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
)

func canvasDiagnosticHTTP(value int) *int     { return &value }
func canvasDiagnosticCode(value int64) *int64 { return &value }

func TestCanvasVideoDiagnosticAllowsOnlySafeNumbers(t *testing.T) {
	const maxSafeInteger int64 = 9007199254740991
	valid := []*domain.CanvasVideoDiagnostic{
		nil,
		{},
		{HTTPStatus: canvasDiagnosticHTTP(0)},
		{HTTPStatus: canvasDiagnosticHTTP(100), BusinessCode: canvasDiagnosticCode(0)},
		{HTTPStatus: canvasDiagnosticHTTP(599), BusinessCode: canvasDiagnosticCode(maxSafeInteger)},
		{BusinessCode: canvasDiagnosticCode(-maxSafeInteger)},
		{Stage: "generation_poll", AssetStatus: canvasDiagnosticHTTP(3), TaskCode: canvasDiagnosticCode(0), AssetCode: canvasDiagnosticCode(212)},
	}
	for _, diagnostic := range valid {
		if !validCanvasDiagnostic(diagnostic) {
			t.Fatalf("valid numeric diagnostic rejected: %#v", diagnostic)
		}
	}
	invalid := []*domain.CanvasVideoDiagnostic{
		{HTTPStatus: canvasDiagnosticHTTP(-1)},
		{HTTPStatus: canvasDiagnosticHTTP(99)},
		{HTTPStatus: canvasDiagnosticHTTP(600)},
		{BusinessCode: canvasDiagnosticCode(maxSafeInteger + 1)},
		{BusinessCode: canvasDiagnosticCode(-maxSafeInteger - 1)},
		{Stage: "https://private.example/?token=secret"},
		{AssetStatus: canvasDiagnosticHTTP(4)},
		{AssetStatus: canvasDiagnosticHTTP(-1)},
		{TaskCode: canvasDiagnosticCode(maxSafeInteger + 1)},
		{AssetCode: canvasDiagnosticCode(-maxSafeInteger - 1)},
	}
	for _, diagnostic := range invalid {
		if validCanvasDiagnostic(diagnostic) {
			t.Fatalf("unsafe numeric diagnostic accepted: %#v", diagnostic)
		}
	}
}

func TestCanvasVideoFirstTerminalEventKeepsFailureDiagnosticInBothRuntimes(t *testing.T) {
	for _, runtime := range []string{"electron", "chrome"} {
		t.Run(runtime, func(t *testing.T) {
			s, ctx, token, device := canvasFixture(t, runtime)
			wf, id := canvasWorkflow(t, s, ctx, device)
			cp := canvasAccepted(t, s, ctx, token, id)
			cp.Phase = "failed"
			worker := domain.WithCanvasAttempt(ctx, 1)
			diagnostic := &domain.CanvasVideoDiagnostic{Stage: "generation_poll", AssetStatus: canvasDiagnosticHTTP(3), TaskCode: canvasDiagnosticCode(212)}
			event := domain.CanvasVideoEvent{Phase: "failed", Reason: "generation_failed", Checkpoint: cp, Diagnostic: diagnostic}
			if err := s.UpdateCanvasVideo(worker, token, id, event); err != nil {
				t.Fatal(err)
			}
			job, err := s.CanvasVideoJob(worker, token, id)
			if err != nil || job.Phase != "failed" || job.Submission != "accepted" || !reflect.DeepEqual(job.Diagnostic, diagnostic) {
				t.Fatal(job, err)
			}
			if err = s.UpdateCanvasVideo(worker, token, id, event); err != nil {
				t.Fatal("identical terminal receipt was not idempotent", err)
			}
			late := diagnostic.Clone()
			*late.TaskCode = 999
			if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "failed", Reason: "generation_failed", Checkpoint: cp, Diagnostic: late}); err == nil {
				t.Fatal("late diagnostics rewrote an ended task")
			}
			run, err := s.RunStatus(ctx, wf, id)
			if err != nil || run.Status != "failed" || !reflect.DeepEqual(run.States["video"].CanvasFailure, diagnostic) {
				t.Fatal(run, err)
			}
			*diagnostic.AssetStatus = 0
			again, _ := s.CanvasVideoJob(worker, token, id)
			if *again.Diagnostic.AssetStatus != 3 || *again.Diagnostic.TaskCode != 212 {
				t.Fatal("diagnostic pointers aliased caller memory", again)
			}
		})
	}
}

func TestCanvasVideoDiagnosticPersistsWithoutInferringQuota(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	wf, id := canvasWorkflow(t, s, ctx, device)
	if _, err := s.ClaimCanvasVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	worker := domain.WithCanvasAttempt(ctx, 1)
	diagnostic := &domain.CanvasVideoDiagnostic{HTTPStatus: canvasDiagnosticHTTP(200), BusinessCode: canvasDiagnosticCode(3)}
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "attention", Reason: "worker_error", Diagnostic: diagnostic}); err != nil {
		t.Fatal(err)
	}
	*diagnostic.BusinessCode = 999
	job, err := s.CanvasVideoJob(worker, token, id)
	if err != nil || job.Diagnostic == nil || *job.Diagnostic.HTTPStatus != 200 || *job.Diagnostic.BusinessCode != 3 || job.Phase != "attention" || job.Submission != "none" {
		t.Fatal(job, err)
	}
	u, err := workflowUser(ctx)
	if err != nil {
		t.Fatal(err)
	}
	state, err := s.canvasVideos.Load(ctx, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	j := state.Jobs[canvasJobIndex(state, id, "")]
	if j.Reason != "worker_error" || j.BillingPolicy != "personal_unbilled" {
		t.Fatal("numeric error was treated as quota or billing evidence", j.Reason, j.BillingPolicy)
	}
	if err = s.ResumeCanvasVideo(ctx, id); err != nil {
		t.Fatal(err)
	}
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing"}); err != nil {
		t.Fatal("older client without diagnostics rejected", err)
	}
	job, err = s.CanvasVideoJob(worker, token, id)
	if err != nil || job.Diagnostic == nil || *job.Diagnostic.BusinessCode != 3 {
		t.Fatal("omitted diagnostic erased its durable checkpoint", job, err)
	}
	run, err := s.RunStatus(ctx, wf, id)
	if err != nil || run.Status != "running" {
		t.Fatal(run, err)
	}
	encoded, err := json.Marshal(j.Diagnostic)
	if err != nil || string(encoded) != `{"httpStatus":200,"businessCode":3}` {
		t.Fatal(string(encoded), err)
	}
}

func TestCanvasVideoDiagnosticValidationPrecedesIdempotentEvent(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "chrome")
	_, id := canvasWorkflow(t, s, ctx, device)
	if _, err := s.ClaimCanvasVideo(ctx, token); err != nil {
		t.Fatal(err)
	}
	worker := domain.WithCanvasAttempt(ctx, 1)
	before, err := s.CanvasVideoJob(worker, token, id)
	if err != nil {
		t.Fatal(err)
	}
	for _, diagnostic := range []*domain.CanvasVideoDiagnostic{
		{HTTPStatus: canvasDiagnosticHTTP(99)},
		{HTTPStatus: canvasDiagnosticHTTP(600)},
		{BusinessCode: canvasDiagnosticCode(9007199254740992)},
		{Stage: "generation_poll", AssetStatus: canvasDiagnosticHTTP(3)},
	} {
		if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Diagnostic: diagnostic}); err == nil {
			t.Fatal("invalid diagnostic accepted by an idempotent event")
		}
	}
	after, err := s.CanvasVideoJob(worker, token, id)
	if err != nil || before.Revision != after.Revision || after.Diagnostic != nil {
		t.Fatal("invalid numeric diagnostic mutated state", before, after, err)
	}
	diagnostic := &domain.CanvasVideoDiagnostic{HTTPStatus: canvasDiagnosticHTTP(0), BusinessCode: canvasDiagnosticCode(0)}
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Diagnostic: diagnostic}); err != nil {
		t.Fatal(err)
	}
	first, err := s.CanvasVideoJob(worker, token, id)
	if err != nil || !reflect.DeepEqual(first.Diagnostic, diagnostic) {
		t.Fatal(first, err)
	}
	if err = s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "preparing", Diagnostic: diagnostic}); err != nil {
		t.Fatal(err)
	}
	second, err := s.CanvasVideoJob(worker, token, id)
	if err != nil || first.Revision != second.Revision {
		t.Fatal("same numeric diagnostic was not idempotent", first, second, err)
	}
}

func TestCanvasVideoSessionNoticeDoesNotPresumeLogin(t *testing.T) {
	message := canvasReasons["session_unavailable"]
	if !strings.Contains(message, "如服务端明确要求") || strings.Contains(message, "当前会话需要登录") {
		t.Fatal(message)
	}
}

func TestCanvasVideoDiagnosticUpdatesPausedMetadataWithoutChangingIdentity(t *testing.T) {
	s, ctx, token, device := canvasFixture(t, "electron")
	_, id := canvasWorkflow(t, s, ctx, device)
	cp := canvasSubmit(t, s, ctx, token, id)
	worker := domain.WithCanvasAttempt(ctx, 1)
	cp.Phase = "review"
	cp.Submission = "unknown"
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "submission_unknown", Checkpoint: cp}); err != nil {
		t.Fatal(err)
	}
	diagnostic := &domain.CanvasVideoDiagnostic{HTTPStatus: canvasDiagnosticHTTP(403), BusinessCode: canvasDiagnosticCode(712017001)}
	if err := s.UpdateCanvasVideo(worker, token, id, domain.CanvasVideoEvent{Phase: "review", Reason: "submission_unknown", Diagnostic: diagnostic}); err != nil {
		t.Fatal("diagnostic-only event for the same paused phase rejected", err)
	}
	job, err := s.CanvasVideoJob(worker, token, id)
	if err != nil || !reflect.DeepEqual(job.Checkpoint, cp) || !reflect.DeepEqual(job.Diagnostic, diagnostic) || job.Phase != "review" || job.Submission != "unknown" {
		t.Fatal("diagnostic changed task identity or control state", job, err)
	}
	if claimed, err := s.ClaimCanvasVideo(ctx, token); err != nil || claimed != nil {
		t.Fatal("numeric diagnostics resumed a paused task", claimed, err)
	}
}
