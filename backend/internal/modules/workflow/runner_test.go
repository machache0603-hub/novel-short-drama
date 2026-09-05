package workflow

import (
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

func TestEditableInputOverrideSkipsUpstream(t *testing.T) {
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
	if got := dto.States["current"].Output; got != "人工修改后的当前输入" {
		t.Fatalf("自定义当前输入不应再叠加上游,得到 %q", got)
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

func TestManualMemory(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, _ := svc.Create(ctx, "记忆测试")
	id := detail.Workflow.ID
	nodes, edges := testGraph()
	if err := svc.Save(ctx, id, SaveReq{Name: "记忆测试", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatalf("保存失败: %v", err)
	}
	if _, err := svc.UpsertMemory(ctx, id, " ", "x"); !errors.Is(err, ErrEmptyMemoryKey) {
		t.Fatalf("空键应被拒绝,得到 %v", err)
	}
	mem, err := svc.UpsertMemory(ctx, id, "世界观", "青岚城修真界")
	if err != nil || len(mem) != 1 || mem[0].By != "手动" {
		t.Fatalf("手动写入不符: %+v err=%v", mem, err)
	}
	// 运行时应继承手动预置的记忆池
	dto := runToEnd(t, svc, id)
	found := false
	for _, m := range dto.Memory {
		if m.Key == "世界观" {
			found = true
		}
	}
	if !found {
		t.Fatal("运行应继承手动预置的记忆池条目")
	}
	mem, err = svc.DeleteMemory(ctx, id, "世界观")
	if err != nil {
		t.Fatalf("删除失败: %v", err)
	}
	for _, m := range mem {
		if m.Key == "世界观" {
			t.Fatal("条目应已删除")
		}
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

func (f *fakeAssetSink) SaveAsset(_ context.Context, dir, name string, _ []byte) (string, error) {
	f.saved = append(f.saved, dir+"/"+name)
	return "as_out", nil
}

type fakeVideoGen struct {
	imgs, auds int
	params     videoParams
}

func (f *fakeVideoGen) Name() string { return "测试视频执行器" }
func (f *fakeVideoGen) GenerateVideo(_ context.Context, req videoRequest) (mediaOutput, int, error) {
	f.imgs, f.auds, f.params = len(req.Images), len(req.Audios), req.Params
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
		{ID: "vid", Title: "成片", Icon: "shot", Role: roleVideo,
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
	if out := dto.States["img"].Output; !strings.Contains(out, "图片块") || !strings.Contains(out, "分镜一.png") {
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
	if len(sink.saved) != 1 || !strings.HasPrefix(sink.saved[0], mediaOutputDir+"/成片-") {
		t.Fatalf("产物应写回资产库「%s」目录,得到:%v", mediaOutputDir, sink.saved)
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
