package app

import (
	"strings"
	"testing"
)

func TestResolveTaskReferencesUsesStableNodeID(t *testing.T) {
	nodes := map[string]NodeDTO{
		"a": {ID: "a", Title: "已改名的任务"},
		"b": {ID: "b", Title: "第二个任务"},
	}
	got := resolveTaskReferences("前 {{任务:a:旧标题}} 后 {{任务：b：第二个任务}}", map[string]bool{"a": true, "b": true}, nodes, map[string]string{"a": "输出 A", "b": "输出 B"})
	if got.Invalid != nil || !got.Found || got.Text != "前 输出 A 后 输出 B" {
		t.Fatalf("任务引用解析错误: %+v", got)
	}
	if strings.Join(got.IDs, ",") != "a,b" {
		t.Fatalf("引用顺序/去重错误: %#v", got.IDs)
	}
}

func TestResolveTaskReferencesRejectsNonDirectOrMissingSource(t *testing.T) {
	nodes := map[string]NodeDTO{"a": {ID: "a", Title: "任务A"}, "img": {ID: "img", Role: roleImage}}
	got := resolveTaskReferences("{{任务:a:A}}/{{任务:img:图片}}/{{任务:missing:不存在}}", map[string]bool{"a": true, "img": true}, nodes, map[string]string{"a": "A"})
	if len(got.Invalid) != 2 || !got.Found || got.Text != "A/{{任务:img:图片}}/{{任务:missing:不存在}}" {
		t.Fatalf("无效任务引用处理错误: %+v", got)
	}
}

func TestConnectedTextKeepsLocalBodyWithoutExplicitReferences(t *testing.T) {
	ctx := testWorkflowContext()
	provider := &capturingProvider{}
	svc := newTestServiceWith(t, provider)
	detail, err := svc.Create(ctx, "上游与本地正文")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{
		{ID: "a", Role: "input", IO: true, Input: "输出 A"},
		{ID: "b", Role: "input", IO: true, Input: "输出 B"},
		{ID: "task", Role: "work", Input: "请整理以上内容", InputMode: "override"},
	}
	edges := []EdgeDTO{{From: "a", To: "task"}, {From: "b", To: "task"}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "上游与本地正文", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	runScopeToEnd(t, svc, detail.Workflow.ID, "b", "single")
	run := runToEnd(t, svc, detail.Workflow.ID)
	if run.Status != "done" {
		t.Fatalf("运行失败: %+v", run)
	}
	want := "输出 A\n\n输出 B\n\n请整理以上内容"
	if provider.input != want {
		t.Fatalf("上游与本地正文未按顺序合并: got=%q want=%q", provider.input, want)
	}
}

func TestConnectedTextExplicitReferenceSelectsOnlyMentionedSource(t *testing.T) {
	ctx := testWorkflowContext()
	provider := &capturingProvider{}
	svc := newTestServiceWith(t, provider)
	detail, err := svc.Create(ctx, "显式任务引用")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{
		{ID: "a", Title: "任务A", Role: "input", IO: true, Input: "输出 A"},
		{ID: "b", Title: "任务B", Role: "input", IO: true, Input: "输出 B"},
		{ID: "task", Role: "work", Input: "仅引用 {{任务:b:任务B}}", InputMode: "override"},
	}
	edges := []EdgeDTO{{From: "a", To: "task"}, {From: "b", To: "task"}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "显式任务引用", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	runScopeToEnd(t, svc, detail.Workflow.ID, "b", "single")
	run := runToEnd(t, svc, detail.Workflow.ID)
	if run.Status != "done" {
		t.Fatalf("运行失败: %+v", run)
	}
	if provider.input != "仅引用 输出 B" {
		t.Fatalf("显式引用不应自动拼入其他上游: %q", provider.input)
	}
}

func TestTaskReferenceInHiddenInstructionStaysOutOfVisibleInput(t *testing.T) {
	ctx := testWorkflowContext()
	provider := &capturingProvider{}
	svc := newTestServiceWith(t, provider)
	detail, err := svc.Create(ctx, "指令中的任务引用")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{
		{ID: "a", Title: "任务A", Role: "input", IO: true, Input: "输出 A"},
		{ID: "b", Title: "任务B", Role: "input", IO: true, Input: "输出 B"},
		{ID: "task", Role: "work", Instructions: "先参考 {{任务:a:任务A}}", Input: "只处理本地正文", InputMode: "override"},
	}
	edges := []EdgeDTO{{From: "a", To: "task"}, {From: "b", To: "task"}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "指令中的任务引用", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	runScopeToEnd(t, svc, detail.Workflow.ID, "b", "single")
	run := runToEnd(t, svc, detail.Workflow.ID)
	if run.Status != "done" {
		t.Fatalf("运行失败: %+v", run)
	}
	if provider.input != "只处理本地正文" {
		t.Fatalf("隐藏指令引用不应进入可见正文: %q", provider.input)
	}
	if !strings.Contains(provider.instruction, "输出 A") || strings.Contains(provider.instruction, "{{任务:") {
		t.Fatalf("隐藏指令中的任务引用未解析: %q", provider.instruction)
	}
}

func TestConnectedTextInvalidReferenceFailsClearly(t *testing.T) {
	ctx := testWorkflowContext()
	provider := &capturingProvider{}
	svc := newTestServiceWith(t, provider)
	detail, err := svc.Create(ctx, "失效任务引用")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{
		{ID: "a", Role: "input", IO: true, Input: "输出 A"},
		{ID: "task", Role: "work", Input: "{{任务:missing:不存在}}", InputMode: "override"},
	}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "失效任务引用", Nodes: nodes, Edges: []EdgeDTO{{From: "a", To: "task"}}}); err != nil {
		t.Fatal(err)
	}
	run := runToEnd(t, svc, detail.Workflow.ID)
	if run.Status != "failed" || !strings.Contains(run.States["task"].Error, "文本上游引用无效") {
		t.Fatalf("失效引用应明确失败: %+v", run)
	}
}
