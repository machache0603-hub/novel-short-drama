package app

import (
	"backend/internal/modules/workflow/internal/task/video"
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestResolveAttachmentRefs(t *testing.T) {
	texts := map[string]string{"角色.txt": "内容A"}
	images := map[string]bool{"图.png": true}
	cases := []struct {
		name     string
		in       string
		want     string
		wantUsed bool
	}{
		{"文本附件内联", "参考{{附件:角色.txt}}结束", "参考内容A结束", true},
		{"中文冒号与空白", "{{附件: 角色.txt }}", "内容A", true},
		{"多次引用都替换", "{{附件:角色.txt}}+{{附件:角色.txt}}", "内容A+内容A", true},
		{"图片替换为标记", "看{{附件:图.png}}", "看【图片附件·图.png】", false},
		{"名称对不上保留原样", "{{附件:不存在.md}}", "{{附件:不存在.md}}", false},
		{"无引用原样返回", "普通文本 {单括号} 不受影响", "普通文本 {单括号} 不受影响", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			used := map[string]bool{}
			got := resolveAttachmentRefs(c.in, texts, images, used)
			if got != c.want {
				t.Fatalf("替换结果不符:got %q, want %q", got, c.want)
			}
			if used["角色.txt"] != c.wantUsed {
				t.Fatalf("used 标记不符:got %v, want %v", used["角色.txt"], c.wantUsed)
			}
		})
	}
}

func TestResumeRunFromNode(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, _ := svc.Create(ctx, "续跑测试")
	id := detail.Workflow.ID
	nodes, edges := testGraph()
	if err := svc.Save(ctx, id, SaveReq{Name: "续跑测试", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatalf("保存失败: %v", err)
	}

	// 没有运行历史时续跑应被拒绝
	if _, err := svc.StartRun(ctx, id, "b", "downstream"); !errors.Is(err, ErrNoReusableRun) {
		t.Fatalf("无历史续跑应返回 ErrNoReusableRun,得到 %v", err)
	}
	// 不存在的节点应被拒绝(先跑一次建立历史)
	first := runToEnd(t, svc, id)
	if first.Status != "done" {
		t.Fatalf("首跑应成功,得到 %s", first.Status)
	}
	if _, err := svc.StartRun(ctx, id, "ghost", "downstream"); !errors.Is(err, ErrNodeNotFound) {
		t.Fatalf("未知节点续跑应返回 ErrNodeNotFound,得到 %v", err)
	}

	// 从 b 续跑:in/a 复用上次输出,b/out 重新执行
	runID, err := svc.StartRun(ctx, id, "b", "downstream")
	if err != nil {
		t.Fatalf("续跑启动失败: %v", err)
	}
	var dto RunDTO
	deadline := time.Now().Add(5 * time.Second)
	for {
		dto, err = svc.RunStatus(ctx, id, runID)
		if err != nil {
			t.Fatalf("查询续跑状态失败: %v", err)
		}
		if dto.Status != "running" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("续跑超时未结束")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if dto.Status != "done" {
		t.Fatalf("续跑应成功结束,得到 %s", dto.Status)
	}
	if dto.States["a"].Output != first.States["a"].Output {
		t.Fatal("未受影响的节点应复用上次输出")
	}
	logText := ""
	for _, l := range dto.Logs {
		logText += l.Message + "\n"
	}
	if !strings.Contains(logText, "复用上次输出") || !strings.Contains(logText, "从「任务B」续跑") {
		t.Fatalf("续跑日志不符:%s", logText)
	}

	// 运行历史应累计(首跑 + 续跑)
	hist, err := svc.RunHistory(ctx, id)
	if err != nil || len(hist) != 2 {
		t.Fatalf("运行历史应有 2 条,得到 %d err=%v", len(hist), err)
	}
}

func TestRerunSingleNode(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, _ := svc.Create(ctx, "单节点重跑测试")
	id := detail.Workflow.ID
	nodes, edges := testGraph()
	if err := svc.Save(ctx, id, SaveReq{Name: "单节点重跑测试", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatalf("保存失败: %v", err)
	}
	first := runToEnd(t, svc, id)

	runID, err := svc.StartRun(ctx, id, "b", "single")
	if err != nil {
		t.Fatalf("单节点重跑启动失败: %v", err)
	}
	dto := waitRunEnd(t, svc, id, runID)
	if dto.Status != "done" {
		t.Fatalf("单节点重跑应成功结束,得到 %s", dto.Status)
	}
	for _, nodeID := range []string{"in", "a", "out"} {
		if dto.States[nodeID].Output != first.States[nodeID].Output {
			t.Fatalf("节点 %s 应复用上次输出", nodeID)
		}
	}
	logText := ""
	for _, l := range dto.Logs {
		logText += l.Message + "\n"
	}
	if !strings.Contains(logText, "仅重跑「任务B」") || !strings.Contains(logText, "「输出」复用上次输出") {
		t.Fatalf("单节点重跑日志不符:%s", logText)
	}
}

func TestTextRunDoesNotCreateImplicitNodesOrExecuteUnconnectedTasks(t *testing.T) {
	for _, mode := range []string{"single", "downstream"} {
		for _, connected := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/connected=%v", mode, connected), func(t *testing.T) {
				ctx := testWorkflowContext()
				svc := newTestService(t)
				detail, err := svc.Create(ctx, "明确执行范围")
				if err != nil {
					t.Fatal(err)
				}
				nodes := []NodeDTO{{ID: "text", Title: "当前任务", Input: "当前正文"}, {ID: "other", Title: "另一文本任务", Input: "其他正文"}, {ID: "isolated", Title: "独立任务", Input: "保持未运行"}}
				edges := []EdgeDTO{}
				if connected {
					edges = append(edges, EdgeDTO{From: "text", To: "other"})
				}
				if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "明确执行范围", Nodes: nodes, Edges: edges}); err != nil {
					t.Fatal(err)
				}
				for attempt := 0; attempt < 2; attempt++ {
					runID, err := svc.StartRun(ctx, detail.Workflow.ID, "text", mode)
					if err != nil {
						t.Fatal(err)
					}
					run := waitRunEnd(t, svc, detail.Workflow.ID, runID)
					if run.Status != "done" || run.States["text"].Status != "done" || run.States["isolated"].Status != "idle" {
						t.Fatalf("unexpected run: %+v", run.States)
					}
					want := "idle"
					if connected && mode == "downstream" {
						want = "done"
					}
					if run.States["other"].Status != want {
						t.Fatalf("other=%s want=%s", run.States["other"].Status, want)
					}
					loaded, err := svc.Get(ctx, detail.Workflow.ID)
					if err != nil {
						t.Fatal(err)
					}
					if len(loaded.Workflow.Nodes) != 3 || len(loaded.Workflow.Edges) != len(edges) {
						t.Fatalf("run changed graph: %+v", loaded.Workflow)
					}
				}
			})
		}
	}
}

func TestCanvasMediaPlannerDoesNotAddPassiveOutput(t *testing.T) {
	workflow := WorkflowDTO{Nodes: []NodeDTO{{ID: "universal", Role: "universal", Instr: "让他生图"}}}
	if changed := ensureTextOutputNodes(&workflow); changed || len(workflow.Nodes) != 1 {
		t.Fatalf("明确生图的万能块不应补充多余输出块: changed=%v nodes=%+v", changed, workflow.Nodes)
	}
	workflow = WorkflowDTO{
		Nodes: []NodeDTO{{ID: "universal", Role: "universal"}, {ID: "image", Role: roleImage}},
		Edges: []EdgeDTO{{From: "universal", To: "image"}},
	}
	if changed := ensureTextOutputNodes(&workflow); changed || len(workflow.Nodes) != 2 {
		t.Fatalf("已有生图下游的万能块不应补充多余输出块: changed=%v nodes=%+v", changed, workflow.Nodes)
	}
	workflow = WorkflowDTO{Nodes: []NodeDTO{
		{ID: "universal", Role: "universal", Instr: "让他生图"},
		{ID: "sink", AutoOutputFor: "universal", Role: "input", Icon: "input", IO: true},
	}}
	if !pruneRedundantAutoOutputs(&workflow) || len(workflow.Nodes) != 1 || workflow.Nodes[0].ID != "universal" {
		t.Fatalf("历史多余自动输出块未被清理: %+v", workflow.Nodes)
	}
}

func TestConnectedInputIgnoresLegacyOverride(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, _ := svc.Create(ctx, "输入覆盖测试")
	id := detail.Workflow.ID
	nodes := []NodeDTO{
		{ID: "source", Title: "上一任务", IO: true, Input: "上游原始输出"},
		{ID: "current", Title: "当前任务", IO: true, Input: "人工修改后的当前输入", InputMode: "override"},
	}
	edges := []EdgeDTO{{From: "source", To: "current"}}
	if err := svc.Save(ctx, id, SaveReq{Name: "输入覆盖测试", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatalf("保存失败: %v", err)
	}
	dto := runToEnd(t, svc, id)
	if got := dto.States["current"].Output; got != "上游原始输出" {
		t.Fatalf("连线输入应原样接收上游，不接受旧自定义覆盖，得到 %q", got)
	}
}

func waitRunEnd(t *testing.T, svc *service, wfID, runID string) RunDTO {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		dto, err := svc.RunStatus(testWorkflowContext(), wfID, runID)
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

func TestLegacyMemoryIsPreservedButNotUsed(t *testing.T) {
	ctx := testWorkflowContext()
	provider := &capturingProvider{}
	svc := newTestServiceWith(t, provider)
	detail, err := svc.Create(ctx, "旧记忆兼容")
	if err != nil {
		t.Fatal(err)
	}
	id := detail.Workflow.ID
	nodes := []NodeDTO{{ID: "a", Title: "任务", Instructions: "独立指令", Input: "任务正文", Reads: []string{"世界观"}, Writes: []string{"世界观"}}}
	if err := svc.Save(ctx, id, SaveReq{Name: "旧记忆兼容", Nodes: nodes}); err != nil {
		t.Fatal(err)
	}
	file, err := svc.repo.Load(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	file.Memory = []MemoryEntry{{Key: "世界观", Value: "不应注入的旧记忆", By: "手动"}}
	if err := svc.repo.Store(ctx, file); err != nil {
		t.Fatal(err)
	}
	run := runToEnd(t, svc, id)
	if run.Status != "done" || len(run.Memory) != 0 {
		t.Fatalf("unexpected run: %+v", run)
	}
	if strings.Contains(provider.instruction, "不应注入的旧记忆") || strings.Contains(provider.input, "不应注入的旧记忆") {
		t.Fatal("legacy memory leaked into request")
	}
	if !strings.Contains(provider.instruction, "独立指令") || provider.input != "任务正文" {
		t.Fatal("task input or instruction changed")
	}
	file, err = svc.repo.Load(ctx, id)
	if err != nil || len(file.Memory) != 1 || file.Memory[0].Value != "不应注入的旧记忆" {
		t.Fatalf("legacy archive changed: %+v %v", file.Memory, err)
	}
}

/* ---------- 图片块 + 视频生成节点 ---------- */

type fakeAssetStore struct{}

func (fakeAssetStore) ReadAsset(_ context.Context, id string) (AssetFile, error) {
	switch id {
	case "as_img":
		return AssetFile{Name: "分镜一.png", Mime: "image/png", Data: []byte{1, 2, 3}}, nil
	case "as_aud":
		return AssetFile{Name: "旁白.mp3", Mime: "audio/mpeg", Data: []byte{9}}, nil
	}
	return AssetFile{}, fmt.Errorf("asset %s not found", id)
}

type fakeAssetSink struct{ saved []string }

func (f *fakeAssetSink) SaveAsset(_ context.Context, dir, name string, _ []byte) (string, string, error) {
	f.saved = append(f.saved, dir+"/"+name)
	return "as_out", name, nil
}

type fakeVideoGen struct {
	imgs, auds int
	params     videoParams
	prompt     string
}

func (f *fakeVideoGen) Name() string { return "测试视频执行器" }
func (f *fakeVideoGen) GenerateVideo(_ context.Context, req videoRequest) (mediaOutput, int, error) {
	f.imgs, f.auds, f.params = len(req.Images), len(req.Audios), req.Params
	f.prompt = req.Prompt
	return mediaOutput{Name: "v.gif", Mime: "image/gif", Data: []byte{7}}, 42, nil
}

// TestImageAndVideoNodes 图片块 → 视频生成块:@ 引用上游图片、参考音频、产物写回资产库。
func TestImageAndVideoNodes(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	sink := &fakeAssetSink{}
	gen := &fakeVideoGen{}
	svc.assets = fakeAssetStore{}
	svc.assetSink = sink
	svc.resolveVideo = func(string) videoGenerator { return gen }

	detail, _ := svc.Create(ctx, "视频链路")
	nodes := []NodeDTO{
		{ID: "img", Title: "分镜图", Icon: "input", IO: true, Role: roleImage,
			Attachments: []AttachmentDTO{{AssetID: "as_img", Name: "分镜一.png", Kind: "img"}}},
		{ID: "vid", Title: "成片", Icon: "shot", Role: roleVideo, Model: "mock",
			Instr:       "以 {{图片:img:分镜一.png}} 为首帧生成视频",
			Video:       &VideoParamsDTO{DurationSec: 5, AspectRatio: "9:16", Resolution: "720p"},
			Attachments: []AttachmentDTO{{AssetID: "as_aud", Name: "旁白.mp3", Kind: "audio"}}},
	}
	edges := []EdgeDTO{{From: "img", To: "vid"}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "视频链路", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatalf("保存失败: %v", err)
	}

	dto := runToEnd(t, svc, detail.Workflow.ID)
	if dto.Status != "done" {
		t.Fatalf("运行应成功结束,得到 %s;日志:%+v", dto.Status, dto.Logs)
	}
	if out := dto.States["img"].Output; out != "【图片】分镜一.png" {
		t.Fatalf("图片块输出应列出图片清单,得到:%s", out)
	}
	vid := dto.States["vid"]
	if vid.OutputAssetID != "as_out" || vid.OutputMime != "image/gif" {
		t.Fatalf("视频节点应携带媒体产物引用,得到:%+v", vid)
	}
	if gen.imgs != 1 || gen.auds != 1 {
		t.Fatalf("视频执行器应收到 1 张参考图与 1 段参考音频,得到 %d/%d", gen.imgs, gen.auds)
	}
	if gen.params != (videoParams{DurationSec: 5, AspectRatio: "9:16", Resolution: "720p"}) {
		t.Fatalf("视频执行器应收到节点配置的生成参数,得到:%+v", gen.params)
	}
	if gen.prompt != "以 【图片1】 为首帧生成视频" {
		t.Fatalf("图片参考应保留本任务提示词: %q", gen.prompt)
	}
	if len(sink.saved) != 1 || sink.saved[0] != video.OutputDir+"/成片.gif" {
		t.Fatalf("产物应写回资产库「%s」目录,得到:%v", video.OutputDir, sink.saved)
	}
}

/* ---------- 角色卡引用 ---------- */

type fakeCharReader struct{}

func (fakeCharReader) CharacterCard(_ context.Context, name string) (CharacterCard, error) {
	if name == "林晚照" || name == "晚晚" {
		return CharacterCard{Name: "林晚照", Aliases: []string{"晚晚"}, Description: "茶庄独女,外柔内韧", PrimaryAssetID: "as_img"}, nil
	}
	return CharacterCard{}, errors.New("not found")
}

// capturingProvider 记录收到的输入,便于断言角色卡摘要已注入。
type capturingProvider struct{ instruction, input string }

func (p *capturingProvider) Name() string { return "capture" }
func (p *capturingProvider) Generate(_ context.Context, instruction, input string) (string, int, error) {
	p.instruction, p.input = instruction, input
	return "OK", 1, nil
}
func (p *capturingProvider) GenerateWithImages(_ context.Context, instruction, input string, imgs []imageInput) (string, int, error) {
	p.instruction, p.input = instruction, input
	return "OK-VISION:" + itoa(len(imgs)), 1, nil
}

// TestCharacterRefInjection {{角色:别名}} 展开:标记替换、摘要入输入、主形象随请求下发。
func TestCharacterRefInjection(t *testing.T) {
	ctx := testWorkflowContext()
	p := &capturingProvider{}
	svc := newTestServiceWith(t, p)
	svc.chars = fakeCharReader{}
	svc.assets = fakeAssetStore{}

	detail, _ := svc.Create(ctx, "角色引用")
	nodes := []NodeDTO{{ID: "a", Title: "分镜", Instr: "以 {{角色:晚晚}} 为主角,再提一次 {{角色:晚晚}};未知的 {{角色:路人甲}} 保留"}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "角色引用", Nodes: nodes}); err != nil {
		t.Fatalf("保存失败: %v", err)
	}
	dto := runToEnd(t, svc, detail.Workflow.ID)
	if dto.Status != "done" {
		t.Fatalf("运行应成功,得到 %s;日志:%+v", dto.Status, dto.Logs)
	}
	if !strings.Contains(p.instruction, "【角色·林晚照】") || strings.Contains(p.instruction, "{{角色:晚晚}}") {
		t.Fatalf("提示词中的角色引用未替换: %s", p.instruction)
	}
	if !strings.Contains(p.instruction, "{{角色:路人甲}}") {
		t.Fatalf("未知角色引用应保留原文: %s", p.instruction)
	}
	if !strings.Contains(p.input, "【角色卡·林晚照】") || !strings.Contains(p.input, "茶庄独女") {
		t.Fatalf("角色卡摘要未注入输入: %s", p.input)
	}
	if strings.Count(p.input, "【角色卡·林晚照】") != 1 {
		t.Fatalf("同一角色应只注入一次: %s", p.input)
	}
	if !strings.HasPrefix(dto.States["a"].Output, "OK-VISION:1") {
		t.Fatalf("主形象应作为图片随请求下发: %+v", dto.States["a"])
	}
}
