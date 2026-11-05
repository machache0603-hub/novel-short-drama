package app

import (
	"context"
	"go/parser"
	"go/token"
	"io/fs"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
)

func TestTaskDispatchAndLegacyCompatibility(t *testing.T) {
	svc := newTestService(t)
	for _, tt := range []struct {
		name string
		node NodeDTO
		task string
	}{
		{"输入", NodeDTO{Role: "input", IO: true}, "input"},
		{"输出", NodeDTO{Role: "output", IO: true}, "output"},
		{"普通任务", NodeDTO{Role: "work"}, "work"},
		{"万能任务", NodeDTO{Role: "universal"}, "universal"},
		{"图片", NodeDTO{Role: "image", IO: true}, "image"},
		{"视频", NodeDTO{Role: "video"}, "video"},
		{"旧 AI 任务", NodeDTO{}, "work"},
		{"旧输入任务", NodeDTO{IO: true}, "input"},
		{"旧输出任务", NodeDTO{IO: true, Icon: "output"}, "output"},
		{"未知角色兼容", NodeDTO{Role: "legacy"}, "work"},
		{"历史 IO 优先", NodeDTO{Role: "universal", IO: true}, "input"},
		{"历史非 IO 输入角色仍调模型", NodeDTO{Role: "input"}, "work"},
		{"图片角色优先", NodeDTO{Role: "image"}, "image"},
		{"视频角色优先", NodeDTO{Role: "video", IO: true}, "video"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			impl := svc.taskFor(testWorkflowContext(), tt.node)
			if got := reflect.TypeOf(impl).PkgPath(); !strings.HasSuffix(got, "/task/"+tt.task) {
				t.Fatalf("任务未使用独立实现: %s", got)
			}
		})
	}
}

func TestTaskTextAdapter(t *testing.T) {
	images := []contract.MediaInputDTO{{Name: "角色", Mime: "image/png", Data: []byte{1}}}
	vision := &capturingProvider{}
	result, err := (taskTextGenerator{provider: vision, title: "视觉任务"}).Generate(context.Background(), "任务指令", "上游输入", images)
	if err != nil || result.Output != "OK-VISION:1" || vision.input != "上游输入" || len(result.Logs) != 0 {
		t.Fatalf("视觉模型适配失败: %+v %v", result, err)
	}
	result, err = (taskTextGenerator{provider: fastProvider{}, title: "文本任务"}).Generate(context.Background(), "足够长的任务指令", "上游输入", images)
	if err != nil || result.Output == "" || len(result.Logs) != 1 || !strings.Contains(result.Logs[0].Message, "已忽略 1 张图片") {
		t.Fatalf("纯文本模型回落失败: %+v %v", result, err)
	}
}

func TestTaskRequestKeepsInstructionOutOfInput(t *testing.T) {
	node := NodeDTO{
		Instructions: "始终保持角色设定与输出格式",
		Instr:        "根据正文生成分镜",
		Input:        "第一章正文",
	}
	req := taskRequest(node, "run_test")
	if req.Instructions != node.Instructions || req.Prompt != node.Instr {
		t.Fatalf("任务指令/提示词未保留独立字段: %+v", req)
	}
	if got := standaloneInput(node); got != node.Input {
		t.Fatalf("隐藏指令或旧提示词泄漏到输入: %q", got)
	}
}

func TestNodeInstructionIsSystemContext(t *testing.T) {
	ctx := testWorkflowContext()
	provider := &capturingProvider{}
	svc := newTestServiceWith(t, provider)
	detail, err := svc.Create(ctx, "指令隔离")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{{
		ID: "task", Title: "文本任务", Role: "work",
		Instructions: "必须遵守项目角色设定",
		Instr:        "按要求整理正文",
		Input:        "待整理正文",
	}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "指令隔离", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	run := runToEnd(t, svc, detail.Workflow.ID)
	if run.Status != "done" {
		t.Fatalf("运行失败: %+v", run)
	}
	if provider.input != "待整理正文" {
		t.Fatalf("模型输入不应包含隐藏指令或提示词: %q", provider.input)
	}
	if !strings.Contains(provider.instruction, "必须遵守项目角色设定") || !strings.Contains(provider.instruction, "按要求整理正文") {
		t.Fatalf("指令和提示词应作为模型上下文传递: %q", provider.instruction)
	}
}

func TestLegacyPromptIsNotDuplicatedAsVisibleInput(t *testing.T) {
	ctx := testWorkflowContext()
	provider := &capturingProvider{}
	svc := newTestServiceWith(t, provider)
	detail, err := svc.Create(ctx, "旧提示词兼容")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{{
		ID: "task", Title: "文本任务", Role: "work",
		Instr: "旧数据中的任务提示词", Input: "",
	}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "旧提示词兼容", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	run := runToEnd(t, svc, detail.Workflow.ID)
	if run.Status != "done" {
		t.Fatalf("运行失败: %+v", run)
	}
	if provider.input != "" {
		t.Fatalf("空 Input 的 AI 节点不应把 Instr 重复作为用户输入: %q", provider.input)
	}
	if !strings.Contains(provider.instruction, nodes[0].Instr) {
		t.Fatalf("旧 Instr 仍应作为任务提示词传给模型: %q", provider.instruction)
	}
}

func TestExplicitTaskRolesRunWithoutWritingMemory(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, err := svc.Create(ctx, "独立任务实现回归")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{
		{ID: "in", Role: "input", IO: true, Input: "创作素材"},
		{ID: "work", Role: "work", Instr: "普通任务指令"},
		{ID: "universal", Role: "universal", Instr: "万能任务指令", Writes: []string{"最终产出"}},
		{ID: "out", Role: "output", IO: true},
	}
	edges := []EdgeDTO{{From: "in", To: "work"}, {From: "work", To: "universal"}, {From: "universal", To: "out"}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "独立任务实现回归", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	run := runToEnd(t, svc, detail.Workflow.ID)
	if run.Status != "done" || len(run.Memory) != 0 || !strings.Contains(run.States["out"].Output, run.States["universal"].Output) {
		t.Fatalf("执行或旧记忆声明隔离回归失败: %+v", run)
	}
}

// 架构回归：任务实现仅依赖内部契约，不直接访问外部业务模块或工作流父包。
func TestTaskPackageBoundary(t *testing.T) {
	err := filepath.WalkDir("../internal/task", func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() || !strings.HasSuffix(path, ".go") {
			return nil
		}
		parsed, err := parser.ParseFile(token.NewFileSet(), path, nil, parser.ImportsOnly)
		if err != nil {
			return err
		}
		for _, spec := range parsed.Imports {
			imported, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				return err
			}
			isVideoDriver := filepath.Dir(path) == filepath.Join("..", "internal", "task", "video") && (imported == "backend/internal/modules/workflow/internal/task/video/minimax_h3" || imported == "backend/internal/modules/workflow/internal/task/video/xuetianai_com" || imported == "backend/internal/modules/workflow/internal/task/video/nocannobb_com" || imported == "backend/internal/modules/workflow/internal/task/video/yihongapi_com" || imported == "backend/internal/modules/workflow/internal/task/video/miaowuai_store")
			isImageDriver := filepath.Dir(path) == filepath.Join("..", "internal", "task", "image") && (imported == "backend/internal/modules/workflow/internal/task/image/image_tasks" || imported == "backend/internal/modules/workflow/internal/task/image/xuetianai_com")
			if strings.HasPrefix(imported, "backend/internal/modules/") && imported != "backend/internal/modules/workflow/internal/task/contract" && !isVideoDriver && !isImageDriver {
				t.Errorf("任务越过接口边界: %s imports %s", path, imported)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}
