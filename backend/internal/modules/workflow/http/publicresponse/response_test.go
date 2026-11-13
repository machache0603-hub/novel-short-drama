package publicresponse

import (
	"encoding/json"
	"errors"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/meter"
	"backend/internal/pkg/publicerr"
)

func TestCanvasFailureProjectionOnlyExposesClosedStagesAndSafeNumericFields(t *testing.T) {
	status, code := 3, int64(212)
	value := domain.NodeRunDTO{Status: "failed", Error: "private upstream response", VideoProgress: &contract.VideoProgressDTO{Phase: "canvas_failed"}, CanvasFailure: &domain.CanvasVideoDiagnostic{Stage: "generation_poll", AssetStatus: &status, TaskCode: &code}}
	out := state(value)
	if out.Error != publicerr.Failed || out.CanvasFailure == nil || out.CanvasFailure == value.CanvasFailure || *out.CanvasFailure.TaskCode != code {
		t.Fatal(out)
	}
	encoded, _ := json.Marshal(out)
	if strings.Contains(string(encoded), "private") || !strings.Contains(string(encoded), `"taskCode":212`) {
		t.Fatal(string(encoded))
	}
	for _, invalid := range []domain.NodeRunDTO{
		{Status: "running", VideoProgress: value.VideoProgress, CanvasFailure: value.CanvasFailure},
		{Status: "failed", CanvasFailure: value.CanvasFailure},
		{Status: "failed", VideoProgress: value.VideoProgress, CanvasFailure: &domain.CanvasVideoDiagnostic{Stage: "https://private/"}},
	} {
		if state(invalid).CanvasFailure != nil {
			t.Fatal("unsafe or unrelated diagnostic exposed")
		}
	}
}

func TestPublicSnapshotsKeepPrivateDiagnosticsAndUserContent(t *testing.T) {
	raw := "generate video task: 喵呜 HTTP 403：insufficient user quota https://private.example secret"
	content := "用户正文 https://user.example 与喵呜 HTTP 403 是需要保留的文字"
	state := domain.NodeRunDTO{Status: "failed", Error: raw, Output: content, Usage: &meter.Usage{ActualCost: "0", RefundedCost: "3", Settled: true}}
	node := domain.NodeDTO{ID: "n", Input: content, Instr: content, ImageGeneration: &domain.ImageGenerationDTO{Error: raw, Notice: raw}, ResultHistory: []domain.NodeResultDTO{{ID: "version", State: state}}}
	run := domain.RunDTO{ID: "run", States: map[string]domain.NodeRunDTO{"n": state}, Logs: []domain.LogEntry{{Level: "error", Message: raw}, {Level: "info", Message: "开始执行(接入 任意服务商)"}}}
	detail := domain.WorkflowDetail{Workflow: domain.WorkflowDTO{Nodes: []domain.NodeDTO{node}}, LastRun: &run}
	values := []any{detail, node, run, []domain.RunDTO{run}, domain.RunUpdateDTO{States: run.States, Logs: run.Logs}, run.States, domain.VideoModelsResp{List: []domain.VideoModelDTO{{ConfigError: raw}}}, domain.VideoModelDTO{ConfigError: raw}}
	for _, value := range values {
		before, _ := json.Marshal(value)
		w := httptest.NewRecorder()
		OK(w, value)
		body := w.Body.String()
		for _, private := range []string{"generate video task", "private.example", "insufficient user quota", "secret", "任意服务商"} {
			if strings.Contains(body, private) {
				t.Fatalf("private detail in %T: %s", value, body)
			}
		}
		after, _ := json.Marshal(value)
		if string(before) != string(after) {
			t.Fatalf("private state mutated: %T", value)
		}
	}
	public := Detail(detail)
	if len(public.LastRun.Logs) != 0 || len(run.Logs) != 2 {
		t.Fatal("公共画布应只返回空日志，私有诊断必须保留")
	}
	if public.Workflow.Nodes[0].Input != content || public.LastRun.States["n"].Output != content || !reflect.DeepEqual(public.LastRun.States["n"].Usage, state.Usage) {
		t.Fatal("user content or billing changed")
	}
}

func TestPublicErrorsKeepStatusCodeAndLocalWalletMessage(t *testing.T) {
	for _, tc := range []struct {
		err          error
		code, status int
		message      string
	}{
		{errs.Conflict(140002, "可用余额不足，请充值"), 140002, 409, "可用余额不足，请充值"},
		{domain.InvalidVideoConfiguration(errors.New("喵呜 https://private.example key=secret")), 60020, 400, publicerr.Parameters},
		{errors.New("generate video task: 喵呜 HTTP 403：insufficient user quota"), 10000, 500, publicerr.Unavailable},
		{errs.InvalidParam(60041, "第 1 张参考图为 31.0MB，超过本站个人账号连接的单张 30MB 上限，请压缩后重试"), 60041, 400, "第 1 张参考图为 31.0MB，超过本站个人账号连接的单张 30MB 上限，请压缩后重试"},
		{errs.InvalidParam(60047, "请先连接 EXE 辅助程序或 Chrome 桥接扩展"), 60047, 400, "请先连接 EXE 辅助程序或 Chrome 桥接扩展"},
		{errs.InvalidParam(60047, "资产写入结果待核对，禁止重复入库"), 60047, 400, "资产写入结果待核对，禁止重复入库"},
	} {
		w := httptest.NewRecorder()
		Error(w, tc.err)
		var body struct {
			Code    int
			Message string
		}
		_ = json.Unmarshal(w.Body.Bytes(), &body)
		if w.Code != tc.status || body.Code != tc.code || body.Message != tc.message {
			t.Fatal(w.Code, body)
		}
	}
}

func TestPublicModelListsHideUpstreamAddress(t *testing.T) {
	private, own := "https://upstream.private.example/v1", "https://my-own.example/v1"
	text := []domain.ModelDTO{{Ref: "route-text:m", Source: "platform", Base: private}, {Ref: "user:1", Source: "user", Base: own}}
	video := domain.VideoModelsResp{List: []domain.VideoModelDTO{{Ref: "platform:h3:m", Source: "platform", Base: private}, {Ref: "user:2", Source: "user", Base: own}}}
	values := []any{text, domain.ModelDTO{Ref: "platform:x", Source: "platform", Base: private}, video, domain.VideoModelDTO{Ref: "managed:p:m", Source: "platform", Base: private}}
	for _, value := range values {
		before, _ := json.Marshal(value)
		w := httptest.NewRecorder()
		OK(w, value)
		if strings.Contains(w.Body.String(), "upstream.private.example") {
			t.Fatalf("upstream address in %T: %s", value, w.Body.String())
		}
		if after, _ := json.Marshal(value); string(before) != string(after) {
			t.Fatalf("private model mutated: %T", value)
		}
	}
	for _, value := range []any{text, video} {
		w := httptest.NewRecorder()
		OK(w, value)
		if !strings.Contains(w.Body.String(), "my-own.example") {
			t.Fatalf("user-owned address lost in %T: %s", value, w.Body.String())
		}
	}
}
