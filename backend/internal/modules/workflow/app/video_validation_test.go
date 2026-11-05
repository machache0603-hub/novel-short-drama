package app

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"backend/internal/pkg/response"
)

func TestVideoRequiresExplicitModel(t *testing.T) {
	reg := newTestVideoRegistry(t)
	if _, _, err := reg.Resolve("").GenerateVideo(context.Background(), videoRequest{Prompt: "视频"}); !errors.Is(err, ErrVideoModelRequired) {
		t.Fatalf("空模型不应模拟: %v", err)
	}
	if err := videoConfigError(context.Background(), reg.Resolve("mock")); !errors.Is(err, ErrVideoModelNotFound) {
		t.Fatalf("已移除的模拟模型不能继续生成: %v", err)
	}
}

func TestVideoPreflightBeforeStartingRun(t *testing.T) {
	ctx := testWorkflowContext()
	for _, tt := range []struct {
		name, ref, key string
		want           error
	}{
		{"缺少模型", "", "", ErrVideoModelRequired},
		{"已失效模型", "user:missing", "", ErrVideoModelNotFound},
		{"已移除模拟", "mock", "", ErrVideoModelNotFound},
		{"缺少Token", "platform:AutoDL:minimax_h3_lightx2v_no_pic", "", nil},
	} {
		t.Run(tt.name, func(t *testing.T) {
			svc := newTestService(t)
			svc.videoModels.platforms = []PlatformVideo{{Name: "AutoDL", Protocol: "autodl-minimax-h3", Base: "https://autodl.art", Models: []string{"minimax_h3_lightx2v_no_pic"}, Key: tt.key}}
			detail, err := svc.Create(ctx, "视频预检")
			if err != nil {
				t.Fatal(err)
			}
			nodes := []NodeDTO{{ID: "text", Instr: "上游任务"}, {ID: "video", Title: "视频", Role: roleVideo, Model: tt.ref}}
			if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "视频预检", Nodes: nodes, Edges: []EdgeDTO{{From: "text", To: "video"}}}); err != nil {
				t.Fatal(err)
			}
			runID, err := svc.StartRun(ctx, detail.Workflow.ID, "text", "downstream")
			if err == nil || runID != "" || len(svc.runs) != 0 {
				t.Fatalf("配置不完整仍启动运行: %s %v", runID, err)
			}
			if tt.want != nil && !errors.Is(err, tt.want) {
				t.Fatalf("配置错误链丢失: %v", err)
			}
			w := httptest.NewRecorder()
			response.Error(w, err)
			if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "视频") {
				t.Fatalf("配置错误应提供可操作的 400 提示: %d %s", w.Code, w.Body)
			}
			// 单独运行其他节点时不误触发下游视频，更不能自动收费重跑。
			if err := svc.validateVideoRun(ctx, nodes, map[string]NodeRunDTO{"video": {Status: "done"}}); err != nil {
				t.Fatalf("不应检查复用的节点: %v", err)
			}
		})
	}
}

func TestVideoModelConfigReadinessAndValidation(t *testing.T) {
	reg := newTestVideoRegistry(t)
	req := UserVideoModelReq{Name: "H3", Protocol: "autodl-minimax-h3", Base: "https://autodl.art", Model: "minimax_h3_lightx2v_no_pic"}
	if _, err := reg.Create(req, 101); err == nil || !strings.Contains(err.Error(), "Token") || len(reg.users) != 0 {
		t.Fatalf("缺少 Token 仍保存模型: %v", err)
	}
	req.Key = "test-secret"
	model, err := reg.Create(req, 101)
	if err != nil || !model.Ready || model.ConfigError != "" {
		t.Fatalf("完整配置未就绪: %+v %v", model, err)
	}
	for _, tt := range []struct{ base, workflow string }{
		{"https://autodl.art/api/v1/comfyui", req.Model},
		{"https://autodl.art?token=secret", req.Model},
		{req.Base, "wrong-workflow"},
	} {
		bad := req
		bad.Base, bad.Model = tt.base, tt.workflow
		if _, err := reg.Update(model.ID, bad, 101); err == nil {
			t.Fatal("错误地址/工作流 ID 未拦截")
		}
		if reg.users[0].Base != req.Base || reg.users[0].Model != req.Model || reg.users[0].Key != req.Key {
			t.Fatal("无效编辑污染已有模型配置")
		}
	}
	// 模拟旧配置：列表给出明确缺失项，不向浏览器暴露密钥或完整内部状态。
	reg.users[0].Key = ""
	listed := reg.List(101)
	if len(listed) != 1 || listed[0].Ready || !strings.Contains(listed[0].ConfigError, "Token") {
		t.Fatalf("缺少密钥应显示不可用: %+v", listed)
	}
}
