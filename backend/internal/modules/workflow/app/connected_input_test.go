package app

import (
	"strings"
	"testing"
)

func TestConnectedInputPreservesRawOutput(t *testing.T) {
	states := map[string]*NodeRunDTO{
		"a": {Output: "  第一行\n\n第二行\n"}, "b": {Output: "后续内容"}, "empty": {Output: ""},
	}
	for _, tt := range []struct {
		name string
		ids  []string
		want string
	}{
		{"单个上游保留空白", []string{"a"}, states["a"].Output},
		{"多上游只有空行", []string{"a", "b"}, states["a"].Output + "\n\n后续内容"},
		{"多接口去重", []string{"a", "a", "b"}, states["a"].Output + "\n\n后续内容"},
		{"空输出不插说明", []string{"empty", "missing"}, ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := connectedInput(tt.ids, states); got != tt.want {
				t.Fatalf("输入被改写: %q", got)
			}
		})
	}
}

func TestStandaloneInputExcludesHiddenInstructions(t *testing.T) {
	for _, tt := range []struct {
		node NodeDTO
		want string
	}{
		{NodeDTO{Instructions: "隐藏约束", Instr: "旧提示", Input: "起始正文"}, "起始正文"},
		{NodeDTO{Instr: "旧提示", Input: "原文"}, "原文"},
		{NodeDTO{Instr: "仅旧提示"}, "仅旧提示"},
		{NodeDTO{Input: "  正文\n"}, "  正文\n"},
		{NodeDTO{}, ""},
	} {
		if got := standaloneInput(tt.node); got != tt.want {
			t.Fatalf("旧字段合并错误: %q", got)
		}
	}
}

func TestConnectedIORunIgnoresLocalInputsAndEmptyFallback(t *testing.T) {
	for _, role := range []string{"input", "output"} {
		for _, tt := range []struct{ name, body string }{{"空输出", ""}, {"长输出", "  原文\n\n" + strings.Repeat("长正文", 1000) + "\n"}} {
			t.Run(role+tt.name, func(t *testing.T) {
				body := tt.body
				ctx := testWorkflowContext()
				svc := newTestService(t)
				detail, err := svc.Create(ctx, "纯输入测试")
				if err != nil {
					t.Fatal(err)
				}
				nodes := []NodeDTO{
					{ID: "source", Role: "input", IO: true, Input: body},
					{ID: "current", Role: role, IO: true, Input: "不应出现的旧输入", InputMode: "override", Instr: "不应回落的提示词"},
					{ID: "out", Role: "output", IO: true},
				}
				if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "纯输入测试", Nodes: nodes, Edges: []EdgeDTO{{From: "source", To: "current"}, {From: "current", To: "out"}}}); err != nil {
					t.Fatal(err)
				}
				run := runToEnd(t, svc, detail.Workflow.ID)
				if run.Status != "done" || run.States["current"].Output != body || run.States["out"].Output != body {
					t.Fatal("任务链输入/输出未原样传递")
				}
			})
		}
	}
}

func TestConnectedModelInputIsOnlyUpstreamOutput(t *testing.T) {
	for _, role := range []string{"work", "universal"} {
		t.Run(role, func(t *testing.T) {
			ctx := testWorkflowContext()
			svc := newTestService(t)
			model := &capturingProvider{}
			svc.resolve = func(string) AIProvider { return model }
			svc.chars = fakeCharReader{}
			svc.assets = fakeAssetStore{}
			detail, err := svc.Create(ctx, "模型输入测试")
			if err != nil {
				t.Fatal(err)
			}
			body := "  上游原文\n\n保留换行\n"
			nodes := []NodeDTO{{ID: "source", IO: true, Input: body}, {ID: "current", Role: role, Input: "不应出现的旧输入", InputMode: "override", Instructions: "当前任务必须遵守的隐藏规则", Instr: "自己的提示词，参考 {{角色:晚晚}}"}}
			if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "模型输入测试", Nodes: nodes, Edges: []EdgeDTO{{From: "source", To: "current"}}}); err != nil {
				t.Fatal(err)
			}
			run := runToEnd(t, svc, detail.Workflow.ID)
			want := body + "\n\n不应出现的旧输入"
			if run.Status != "done" || model.input != want {
				t.Fatalf("模型输入应保留上游与本任务正文: got=%q want=%q", model.input, want)
			}
			if !strings.Contains(model.instruction, "当前任务必须遵守的隐藏规则") || !strings.Contains(model.instruction, "自己的提示词") || !strings.Contains(model.instruction, "【角色·林晚照】") {
				t.Fatalf("节点提示词应进入模型上下文,得到 %q", model.instruction)
			}
		})
	}
}
