package app

import (
	"context"
	"errors"
	"testing"
)

func TestAssistSelectedModel(t *testing.T) {
	for _, mode := range []string{"polish", "node"} {
		for _, tc := range []struct {
			name, ref, want string
			invalid         bool
		}{
			{name: "默认模型"},
			{name: "平台模型", ref: "platform:系统:model-b", want: "platform:系统:model-b"},
			{name: "旧格式平台模型", ref: "platform:legacy", want: "platform:legacy"},
			{name: "自定义模型", ref: "user:own", want: "user:own"},
			{name: "模拟模型已移除", ref: "mock", invalid: true},
			{name: "修剪空格", ref: " user:own ", want: "user:own"},
			{name: "他人模型", ref: "user:other", invalid: true},
			{name: "已删除模型", ref: "user:deleted", invalid: true},
			{name: "未注册的平台模型", ref: "platform:系统:unknown", invalid: true},
			{name: "不接受原始模型名", ref: "model-b", invalid: true},
		} {
			t.Run(mode+"/"+tc.name, func(t *testing.T) {
				svc := newTestService(t)
				svc.models.Platforms = []PlatformAI{
					{Name: "系统", Models: []string{"model-a", "model-b"}},
					{Name: "旧配置", Models: []string{"legacy"}, Legacy: true},
				}
				svc.models.Users = []userModel{
					{ID: "own", OwnerID: 1, Name: "自用"},
					{ID: "other", OwnerID: 2, Name: "其他用户"},
				}
				var refs []string
				svc.resolve = func(ref string) AIProvider {
					refs = append(refs, ref)
					return fastProvider{}
				}
				resp, err := svc.Assist(testWorkflowContext(), AssistReq{Mode: mode, Model: tc.ref, Prompt: "更简洁", Instr: "原始内容"})
				if tc.invalid {
					if !errors.Is(err, ErrModelNotFound) || len(refs) != 0 {
						t.Fatalf("无效模型不应回落或调用执行器: refs=%v err=%v", refs, err)
					}
					return
				}
				if err != nil || resp.Instr == "" || len(refs) != 1 || refs[0] != tc.want {
					t.Fatalf("未使用指定模型: refs=%v want=%q resp=%+v err=%v", refs, tc.want, resp, err)
				}
			})
		}
	}
}

func TestAssistSelectedModelRequiresUser(t *testing.T) {
	svc := newTestService(t)
	svc.resolve = func(string) AIProvider {
		t.Fatal("未登录不得解析模型或发起生成")
		return nil
	}
	_, err := svc.Assist(context.Background(), AssistReq{Mode: "polish", Model: "mock", Instr: "原始内容"})
	if !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("需要鉴权: %v", err)
	}
}
