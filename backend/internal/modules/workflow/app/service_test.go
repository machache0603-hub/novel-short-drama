package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/modules/workflow/providers/ai"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"
)

// fastProvider 测试用:即时返回,便于跑完整个执行引擎。
type fastProvider struct{}

func (fastProvider) Name() string { return "测试执行器" }
func (fastProvider) Generate(_ context.Context, instruction, input string) (string, int, error) {
	return "OUT[" + instruction[:min(6, len(instruction))] + "|in:" + itoa(len(input)) + "]", 10, nil
}
func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	s := ""
	for n > 0 {
		s = string(rune('0'+n%10)) + s
		n /= 10
	}
	return s
}

// jsonProvider 测试用:按 assist 约定返回 JSON。
type jsonProvider struct{}

func (jsonProvider) Name() string { return "json" }
func (jsonProvider) Generate(context.Context, string, string) (string, int, error) {
	return "```json\n{\"title\":\"英译台词\",\"instr\":\"1. 逐句翻译台词为英文;2. 保留情绪标签。\"}\n```", 5, nil
}

type kindProvider struct{}

func (kindProvider) Name() string { return "deepseek-chat" }
func (kindProvider) Generate(context.Context, string, string) (string, int, error) {
	return `{"items":[{"index":1,"kind":"scene","reason":"描述的是室内环境"},{"index":2,"kind":"prop","reason":"描述的是一柄长剑"}]}`, 8, nil
}

func newTestRegistry(t *testing.T) *modelRegistry {
	t.Helper()
	reg, err := newModelRegistry(newFileUserModelStore(t.TempDir()), nil)
	if err != nil {
		t.Fatalf("初始化模型注册表失败: %v", err)
	}
	return reg
}

func newTestVideoRegistry(t *testing.T) *videoModelRegistry {
	t.Helper()
	reg, err := newVideoModelRegistry(newFileUserVideoModelStore(t.TempDir()), nil)
	if err != nil {
		t.Fatalf("初始化视频模型注册表失败: %v", err)
	}
	return reg
}

func newTestServiceWith(t *testing.T, p AIProvider) *service {
	t.Helper()
	repo, err := newFSRepository(t.TempDir())
	if err != nil {
		t.Fatalf("初始化仓库失败: %v", err)
	}
	tpls, err := newFileTemplateStore(t.TempDir())
	if err != nil {
		t.Fatalf("初始化模板库失败: %v", err)
	}
	return newService(repo, newTestRegistry(t), newTestVideoRegistry(t), tpls, func(string) AIProvider { return p }, nil, nil, nil, slog.Default())
}

func newTestService(t *testing.T) *service {
	return newTestServiceWith(t, fastProvider{})
}

// testGraph 构造测试图:in(IO) → a / b(扇出)→ out(IO,扇入)。
func testGraph() ([]NodeDTO, []EdgeDTO) {
	nodes := []NodeDTO{
		{ID: "in", Title: "输入", Icon: "input", IO: true, Instr: "占位输入文本", Reads: []string{}, Writes: []string{}},
		{ID: "a", Title: "任务A", Instr: "执行任务A的提示词", Writes: []string{"设定"}},
		{ID: "b", Title: "任务B", Instr: "执行任务B的提示词", Reads: []string{"设定"}},
		{ID: "out", Title: "输出", Icon: "output", IO: true},
	}
	edges := []EdgeDTO{
		{From: "in", To: "a"}, {From: "in", To: "b"},
		{From: "a", To: "out"}, {From: "b", To: "out"},
	}
	return nodes, edges
}

func TestValidateGraph(t *testing.T) {
	n := func(ids ...string) []NodeDTO {
		var out []NodeDTO
		for _, id := range ids {
			out = append(out, NodeDTO{ID: id, Title: id})
		}
		return out
	}
	tests := []struct {
		name    string
		nodes   []NodeDTO
		edges   []EdgeDTO
		wantErr bool
	}{
		{"正常链路", n("a", "b", "c"), []EdgeDTO{{From: "a", To: "b"}, {From: "b", To: "c"}}, false},
		{"扇出扇入", n("a", "b", "c", "d"), []EdgeDTO{{From: "a", To: "b"}, {From: "a", To: "c"}, {From: "b", To: "d"}, {From: "c", To: "d"}}, false},
		{"空图合法", nil, nil, false},
		{"有环", n("a", "b"), []EdgeDTO{{From: "a", To: "b"}, {From: "b", To: "a"}}, true},
		{"自环", n("a"), []EdgeDTO{{From: "a", To: "a"}}, true},
		{"悬空连线", n("a"), []EdgeDTO{{From: "a", To: "ghost"}}, true},
		{"重复节点", []NodeDTO{{ID: "a"}, {ID: "a"}}, nil, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateGraph(tt.nodes, tt.edges)
			if (err != nil) != tt.wantErr {
				t.Fatalf("validateGraph err = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func TestCreateEmptyAndSave(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)

	detail, err := svc.Create(ctx, "空白工作流")
	if err != nil {
		t.Fatalf("创建失败: %v", err)
	}
	if len(detail.Workflow.Nodes) != 0 || len(detail.Workflow.Edges) != 0 || detail.Workflow.Instructions != "" {
		t.Fatalf("新建工作流应为空画布,得到 %d 节点 %d 连线", len(detail.Workflow.Nodes), len(detail.Workflow.Edges))
	}

	// 空工作流直接运行应被拒绝
	if _, err := svc.StartRun(ctx, detail.Workflow.ID, "in", "single"); !errors.Is(err, ErrEmptyFlow) {
		t.Fatalf("空工作流运行应返回 ErrEmptyFlow,得到 %v", err)
	}

	nodes, edges := testGraph()
	nodes[1].Instructions = "任务 A 专属指令"
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "空白工作流", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatalf("保存失败: %v", err)
	}
	got, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil || len(got.Workflow.Nodes) != 4 || got.Workflow.Nodes[1].Instructions != "任务 A 专属指令" {
		t.Fatalf("读回不符: %d 节点 err=%v", len(got.Workflow.Nodes), err)
	}
	// 任务指令是节点级的:其他节点不受影响
	if got.Workflow.Nodes[2].Instructions != "" {
		t.Fatalf("任务指令不应扩散到其他节点,得到 %q", got.Workflow.Nodes[2].Instructions)
	}

	// 带环的图应被拒绝
	bad := SaveReq{Name: "x", Nodes: nodes, Edges: append(edges, EdgeDTO{From: "out", To: "in"})}
	if err := svc.Save(ctx, detail.Workflow.ID, bad); !errors.Is(err, ErrInvalidGraph) {
		t.Fatalf("带环图应返回 ErrInvalidGraph,得到 %v", err)
	}
}

func runToEnd(t *testing.T, svc *service, wfID string) RunDTO {
	t.Helper()
	ctx := testWorkflowContext()
	detail, err := svc.Get(ctx, wfID)
	if err != nil {
		t.Fatal(err)
	}
	return runScopeToEnd(t, svc, wfID, detail.Workflow.Nodes[0].ID, "downstream")
}

func runScopeToEnd(t *testing.T, svc *service, wfID, from, mode string) RunDTO {
	t.Helper()
	ctx := testWorkflowContext()
	runID, err := svc.StartRun(ctx, wfID, from, mode)
	if err != nil {
		t.Fatalf("启动运行失败: %v", err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		dto, err := svc.RunStatus(ctx, wfID, runID)
		if err != nil {
			t.Fatalf("查询运行状态失败: %v", err)
		}
		if dto.Status != "running" {
			return dto
		}
		if time.Now().After(deadline) {
			t.Fatal("运行超时未结束")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestRunToCompletion(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, _ := svc.Create(ctx, "运行测试")
	nodes, edges := testGraph()
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "运行测试", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatalf("保存失败: %v", err)
	}

	dto := runToEnd(t, svc, detail.Workflow.ID)
	if dto.Status != "done" {
		t.Fatalf("运行应成功结束,得到 %s", dto.Status)
	}
	for id, st := range dto.States {
		if st.Status != "done" {
			t.Fatalf("节点 %s 状态应为 done,得到 %s", id, st.Status)
		}
	}
	if dto.States["out"].Output == "" {
		t.Fatal("扇入的输出节点应有输出")
	}
	if len(dto.Memory) != 0 {
		t.Fatal("旧写入声明不应产生记忆池条目")
	}
	got, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil || got.LastRun == nil || got.LastRun.Status != "done" {
		t.Fatalf("LastRun 应已持久化,err=%v", err)
	}
}

func TestNodeInputFeedsRun(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, _ := svc.Create(ctx, "输入测试")
	nodes, edges := testGraph()
	nodes[0].Input = "第一章 雨夜来客……(用户粘贴的小说全文)"
	nodes[0].Instr = "" // 单输入编辑器保存时同时清空旧描述字段
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "输入测试", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatalf("保存失败: %v", err)
	}
	dto := runToEnd(t, svc, detail.Workflow.ID)
	if dto.States["in"].Output != "第一章 雨夜来客……(用户粘贴的小说全文)" {
		t.Fatalf("IO 节点应直通用户输入文本,得到 %q", dto.States["in"].Output)
	}
}

func TestProviderProtocolSelection(t *testing.T) {
	// 未配置协议的旧配置：Anthropic 官方地址走原生 Messages API,其余走 OpenAI 兼容协议
	protocolOf := func(p AIProvider) ai.Protocol {
		v, ok := p.(interface{ Protocol() ai.Protocol })
		if !ok {
			t.Fatalf("unexpected provider %T", p)
		}
		return v.Protocol()
	}
	if protocolOf(newHTTPProvider("https://api.anthropic.com", "sk-ant-x", "claude-opus-4-8")) != ai.ProtocolMessages {
		t.Fatal("anthropic.com 应解析为原生 Anthropic 执行器")
	}
	if protocolOf(newHTTPProvider("https://api.anthropic.com/v1", "sk-ant-x", "claude-opus-4-8")) != ai.ProtocolMessages {
		t.Fatal("带 /v1 后缀的 anthropic 地址也应识别")
	}
	if protocolOf(newHTTPProvider("https://api.deepseek.com/v1", "sk-x", "deepseek-chat")) != ai.ProtocolChatCompletions {
		t.Fatal("非 anthropic 地址应解析为 OpenAI 兼容执行器")
	}
	// 域名判断不被子串欺骗
	if protocolOf(newHTTPProvider("https://anthropic.com.evil.example/v1", "k", "m")) != ai.ProtocolChatCompletions {
		t.Fatal("伪装域名不应被识别为 anthropic")
	}
	// /v1 后缀归一化,避免拼出 /v1/v1/messages
	p := newAnthropicProvider("https://api.anthropic.com/v1/", "k", "claude-opus-4-8")
	if p.BaseURL() != "https://api.anthropic.com" {
		t.Fatalf("base 归一化不符: %s", p.BaseURL())
	}
}

func TestModelRegistry(t *testing.T) {
	dir := t.TempDir()
	// 两家平台服务商:P 配了 Key,Q 未配 Key;P 使用旧的单服务商引用格式
	reg, err := newModelRegistry(newFileUserModelStore(dir), []PlatformAI{
		{Name: "P", Base: "https://p.example/v1", Key: "pk-abc", Models: []string{"chat-a", "chat-b"}, Legacy: true},
		{Name: "Q", Base: "https://q.example/v1", Key: "", Models: []string{"q-mini"}},
	})
	if err != nil {
		t.Fatalf("初始化失败: %v", err)
	}

	list := reg.List()
	if len(list) != 3 {
		t.Fatalf("初始列表应为 3 个平台模型，无内置模拟,得到 %+v", list)
	}
	if list[0].Ref != "platform:chat-a" { // Legacy 服务商沿用旧引用格式
		t.Fatalf("Legacy 服务商引用格式不符: %s", list[1].Ref)
	}
	if list[2].Ref != "platform:Q:q-mini" {
		t.Fatalf("多服务商引用格式不符: %s", list[2].Ref)
	}

	m, err := reg.Create(UserModelReq{Name: "我的 Kimi", Base: "https://api.moonshot.cn/v1", Model: "moonshot-v1-8k", Key: "sk-1234567890abc"})
	if err != nil {
		t.Fatalf("创建用户模型失败: %v", err)
	}
	if m.KeyMasked == "" || strings.Contains(m.KeyMasked, "1234567890") {
		t.Fatalf("Key 应打码返回,得到 %q", m.KeyMasked)
	}
	if _, err := reg.Create(UserModelReq{Name: " ", Base: "x", Model: "y"}); !errors.Is(err, ErrInvalidModel) {
		t.Fatalf("缺字段应返回 ErrInvalidModel,得到 %v", err)
	}

	// 解析:用户模型 → openAI;平台(新旧格式)→ 各自服务商;未配 Key 的服务商 → 模拟
	if _, ok := reg.Resolve("user:" + m.ID).(*openAIProvider); !ok {
		t.Fatal("用户模型应解析为 openAIProvider")
	}
	if _, ok := reg.Resolve("platform:chat-b").(*openAIProvider); !ok {
		t.Fatal("旧格式平台引用应按模型 id 找到服务商 P")
	}
	if p, ok := reg.Resolve("platform:Q:q-mini").(unavailableModelProvider); !ok {
		t.Fatalf("未配 Key 的服务商应拒绝运行,得到 %T", p)
	}
	if _, ok := reg.Resolve("mock").(unavailableModelProvider); !ok {
		t.Fatal("mock 引用应拒绝运行")
	}
	if _, ok := reg.Resolve("旧名字").(unavailableModelProvider); !ok {
		t.Fatal("未知引用应拒绝运行，不切换付费模型")
	}

	// 更新:Key 传空保持原值
	upd, err := reg.Update(m.ID, UserModelReq{Name: "Kimi 改名", Base: "https://api.moonshot.cn/v1", Model: "moonshot-v1-32k", Key: ""})
	if err != nil || upd.Name != "Kimi 改名" || upd.KeyMasked == "" {
		t.Fatalf("更新不符: %+v err=%v", upd, err)
	}

	// 持久化:重新加载仍在
	reg2, err := newModelRegistry(newFileUserModelStore(dir), nil)
	if err != nil || len(reg2.List()) != 1 { // 仅用户模型
		t.Fatalf("重载后应保留用户模型,err=%v", err)
	}
	// 无平台配置时,用户模型仍可用,未知引用回落到 mock
	if _, ok := reg2.Resolve("旧名字").(unavailableModelProvider); !ok {
		t.Fatal("无平台配置时未知引用应拒绝运行")
	}

	if err := reg.Delete(m.ID); err != nil {
		t.Fatalf("删除失败: %v", err)
	}
	if err := reg.Delete(m.ID); !errors.Is(err, ErrModelNotFound) {
		t.Fatalf("重复删除应返回 ErrModelNotFound,得到 %v", err)
	}
}

func TestTemplateStore(t *testing.T) {
	dir := t.TempDir()
	store, err := newFileTemplateStore(dir)
	if err != nil {
		t.Fatalf("初始化失败: %v", err)
	}
	if items, _ := store.List(); len(items) != 0 {
		t.Fatal("模板库初始应为空,不带示例数据")
	}

	tpl, err := store.Create(TemplateReq{Title: "台词翻译", Instr: "把台词翻译成英文", Model: "mock"})
	if err != nil || tpl.ID == "" || tpl.Icon != "custom" {
		t.Fatalf("创建不符: %+v err=%v", tpl, err)
	}
	if _, err := store.Create(TemplateReq{Title: " ", Instr: "x"}); !errors.Is(err, ErrInvalidTemplate) {
		t.Fatalf("缺标题应返回 ErrInvalidTemplate,得到 %v", err)
	}

	// 持久化:重新加载仍在
	store2, err := newFileTemplateStore(dir)
	items2, _ := store2.List()
	if err != nil || len(items2) != 1 || items2[0].Title != "台词翻译" {
		t.Fatalf("重载后应保留模板,err=%v", err)
	}

	if err := store.Delete(tpl.ID); err != nil {
		t.Fatalf("删除失败: %v", err)
	}
	if err := store.Delete(tpl.ID); !errors.Is(err, ErrTemplateNotFound) {
		t.Fatalf("重复删除应返回 ErrTemplateNotFound,得到 %v", err)
	}
}

func TestBuildSplitInstruction(t *testing.T) {
	// 有任务指令:组装后可以完整拆回两部分
	combined := contract.BuildInstruction("本任务专属要求", "任务提示词第一行\n第二行")
	instr, prompt := contract.SplitInstruction(combined)
	if instr != "本任务专属要求" || prompt != "任务提示词第一行\n第二行" {
		t.Fatalf("拆解不符: instr=%q prompt=%q", instr, prompt)
	}
	// 无任务指令:instr 为空,任务提示词保持原文
	instr, prompt = contract.SplitInstruction(contract.BuildInstruction("", "只有任务"))
	if instr != "" || prompt != "只有任务" {
		t.Fatalf("无任务指令拆解不符: instr=%q prompt=%q", instr, prompt)
	}
}

func TestMigrateGlobalInstr(t *testing.T) {
	wf := WorkflowDTO{
		Instructions: " 旧的全局指令 ",
		Nodes: []NodeDTO{
			{ID: "in", IO: true},
			{ID: "a"},
			{ID: "b", Instructions: "b 自己的指令"},
		},
	}
	if !migrateGlobalInstr(&wf) {
		t.Fatal("存在旧全局指令时应触发迁移")
	}
	if wf.Instructions != "" {
		t.Fatalf("迁移后旧字段应清空,得到 %q", wf.Instructions)
	}
	if wf.Nodes[0].Instructions != "" {
		t.Fatal("IO 节点不应迁入指令")
	}
	if wf.Nodes[1].Instructions != "旧的全局指令" {
		t.Fatalf("空指令的 AI 节点应迁入旧全局指令,得到 %q", wf.Nodes[1].Instructions)
	}
	if wf.Nodes[2].Instructions != "b 自己的指令" {
		t.Fatalf("已有指令的节点不应被覆盖,得到 %q", wf.Nodes[2].Instructions)
	}
	if migrateGlobalInstr(&wf) {
		t.Fatal("无旧全局指令时不应再次迁移")
	}
}

func TestLegacyMemoryDeclarationsIgnoredAcrossWorkflows(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)

	mkFlow := func(name, memKey string) string {
		t.Helper()
		d, err := svc.Create(ctx, name)
		if err != nil {
			t.Fatalf("创建 %s 失败: %v", name, err)
		}
		nodes := []NodeDTO{{ID: "a", Title: "任务", Instr: "写设定", Writes: []string{memKey}}}
		if err := svc.Save(ctx, d.Workflow.ID, SaveReq{Name: name, Nodes: nodes}); err != nil {
			t.Fatalf("保存 %s 失败: %v", name, err)
		}
		return d.Workflow.ID
	}
	wfA := mkFlow("工作流甲", "甲的设定")
	wfB := mkFlow("工作流乙", "乙的设定")

	runA := runToEnd(t, svc, wfA)
	runB := runToEnd(t, svc, wfB)

	// 旧记忆读写声明不再产生新数据
	if len(runA.Memory) != 0 {
		t.Fatalf("甲的记忆池不符: %+v", runA.Memory)
	}
	if len(runB.Memory) != 0 {
		t.Fatalf("乙的记忆池不符: %+v", runB.Memory)
	}
	// 跨工作流查询运行状态应被拒绝
	if _, err := svc.RunStatus(ctx, wfB, runA.ID); !errors.Is(err, ErrRunNotFound) {
		t.Fatalf("跨工作流读运行状态应返回 ErrRunNotFound,得到 %v", err)
	}

	// 再次运行甲:已结束的旧运行应从注册表清除,旧 runID 不再可查
	_ = runToEnd(t, svc, wfA)
	if _, err := svc.RunStatus(ctx, wfA, runA.ID); !errors.Is(err, ErrRunNotFound) {
		t.Fatalf("旧运行应已从注册表清除,得到 %v", err)
	}
	svc.mu.Lock()
	cnt := 0
	for _, r := range svc.runs {
		if r.wfID == wfA {
			cnt++
		}
	}
	svc.mu.Unlock()
	if cnt != 1 {
		t.Fatalf("注册表中同一工作流应只保留最新一次运行,得到 %d", cnt)
	}
}

func TestMigrateIONodes(t *testing.T) {
	wf := WorkflowDTO{Nodes: []NodeDTO{
		{ID: "a", IO: true, Instr: "这是一段很长很长的小说全文内容", Input: "短占位"},
		{ID: "b", IO: true, Instr: "旧内容", Input: ""},
		{ID: "c", IO: true, Instr: "", Input: "已有输入"},
		{ID: "d", IO: false, Instr: "AI 任务的提示词", Input: ""},
	}}
	if !migrateIONodes(&wf) {
		t.Fatal("存在待迁移的 IO 节点时应触发迁移")
	}
	if wf.Nodes[0].Input != "这是一段很长很长的小说全文内容" || wf.Nodes[0].Instr != "" {
		t.Fatalf("两字段都有内容时应保留更长的一份: input=%q instr=%q", wf.Nodes[0].Input, wf.Nodes[0].Instr)
	}
	if wf.Nodes[1].Input != "旧内容" || wf.Nodes[1].Instr != "" {
		t.Fatalf("input 为空时应迁入 instr 内容: %+v", wf.Nodes[1])
	}
	if wf.Nodes[2].Input != "已有输入" {
		t.Fatalf("instr 为空的 IO 节点不应变化: %+v", wf.Nodes[2])
	}
	if wf.Nodes[3].Instr != "AI 任务的提示词" {
		t.Fatalf("非 IO 节点的提示词不应被动: %+v", wf.Nodes[3])
	}
	if migrateIONodes(&wf) {
		t.Fatal("迁移完成后不应再次触发")
	}
}

func TestAssist(t *testing.T) {
	ctx := testWorkflowContext()

	// 模型按约定输出 JSON → 解析出标题与指令
	svcJSON := newTestServiceWith(t, jsonProvider{})
	resp, err := svcJSON.Assist(ctx, AssistReq{Mode: "node", Prompt: "把台词翻译成英文"})
	if err != nil || resp.Title != "英译台词" || resp.Instr == "" {
		t.Fatalf("node 模式 JSON 解析不符: %+v, err=%v", resp, err)
	}

	// 模型没按 JSON 输出 → 兜底:标题取自描述,原文当指令
	svcPlain := newTestServiceWith(t, fastProvider{})
	resp, err = svcPlain.Assist(ctx, AssistReq{Mode: "node", Prompt: "生成场景氛围描述"})
	if err != nil || resp.Title == "" || resp.Instr == "" {
		t.Fatalf("node 模式兜底不符: %+v, err=%v", resp, err)
	}

	// 默认执行器为内置模拟时走本地生成
	svcMock := newTestServiceWith(t, mockProvider{})
	resp, err = svcMock.Assist(ctx, AssistReq{Mode: "node", Prompt: "统计人物出场次数"})
	if err != nil || resp.Instr == "" {
		t.Fatalf("模拟 node 模式不符: %+v, err=%v", resp, err)
	}
	resp, err = svcMock.Assist(ctx, AssistReq{Mode: "polish", Prompt: "更简洁", Instr: "原始指令"})
	if err != nil || resp.Instr == "" {
		t.Fatalf("模拟 polish 模式不符: %+v, err=%v", resp, err)
	}
	resp, err = svcMock.Assist(ctx, AssistReq{Mode: "create-nodes", Prompt: "创建三个生成图片的人物场景，名字分别命名为1、2、3"})
	if !errors.Is(err, ErrInvalidAssist) {
		t.Fatalf("未配置真实 AI 时不能由本地代码猜测节点类型: resp=%+v err=%v", resp, err)
	}

	// 导入资料分类默认走 AI；结果按 index 对齐并规范为三种类型。
	kindInput := `[{"index":1,"name":"雨夜客堂","description":"这个场景位于陈家府邸内"},{"index":2,"name":"长剑","description":"一柄玄铁武器"}]`
	resp, err = newTestServiceWith(t, kindProvider{}).Assist(ctx, AssistReq{Mode: "classify-preset-kind", Prompt: kindInput})
	if err != nil || len(resp.Kinds) != 2 || resp.Kinds[0].Kind != "scene" || resp.Kinds[1].Kind != "prop" || resp.Model != "deepseek-chat" {
		t.Fatalf("AI 资料分类结果不符: %+v, err=%v", resp, err)
	}
	resp, err = svcMock.Assist(ctx, AssistReq{Mode: "classify-preset-kind", Prompt: kindInput})
	if err != nil || len(resp.Kinds) != 2 || resp.Kinds[0].Kind != "scene" || resp.Kinds[1].Kind != "prop" {
		t.Fatalf("模拟资料分类兜底不符: %+v, err=%v", resp, err)
	}

	// 非法请求
	if _, err := svcMock.Assist(ctx, AssistReq{Mode: "node", Prompt: "  "}); !errors.Is(err, ErrInvalidAssist) {
		t.Fatalf("空描述应返回 ErrInvalidAssist,得到 %v", err)
	}
	if _, err := svcMock.Assist(ctx, AssistReq{Mode: "polish", Prompt: "x"}); !errors.Is(err, ErrInvalidAssist) {
		t.Fatalf("polish 缺原指令应返回 ErrInvalidAssist,得到 %v", err)
	}
	if _, err := svcMock.Assist(ctx, AssistReq{Mode: "chat", Prompt: "x"}); !errors.Is(err, ErrInvalidAssist) {
		t.Fatalf("未知模式应返回 ErrInvalidAssist,得到 %v", err)
	}
}
