package app

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestVideoInputOverrideIsLocalAndPersists(t *testing.T) {
	ctx, svc := testWorkflowContext(), newTestService(t)
	gen := &versionCaptureGen{calls: make(chan videoRequest, 8)}
	svc.assetSink = &versionAssetSink{}
	svc.resolveVideo = func(string) videoGenerator { return gen }
	detail, err := svc.Create(ctx, "视频本块输入")
	if err != nil {
		t.Fatal(err)
	}
	id := detail.Workflow.ID
	edit := "  当前视频修改\n" + strings.Repeat("完整提示词\n", 1000) + "结尾\n"
	nodes := []NodeDTO{
		{ID: "source", Role: "input", IO: true, Input: "上游原始内容"},
		{ID: "edited", Role: roleVideo, Model: "mock", VideoInputOverride: &edit},
		{ID: "sibling", Role: roleVideo, Model: "mock", Input: "历史旧字段不应生效", InputMode: "override"},
		{ID: "ordinary", Role: "output", IO: true, VideoInputOverride: &edit},
	}
	edges := []EdgeDTO{{From: "source", To: "edited"}, {From: "source", To: "sibling"}, {From: "source", To: "ordinary"}}
	save := func() {
		t.Helper()
		if err := svc.Save(ctx, id, SaveReq{Name: "视频本块输入", Nodes: nodes, Edges: edges}); err != nil {
			t.Fatal(err)
		}
		// 经过仓库及 JSON 往返，省略与显式空字符串必须保持不同。
		got, err := svc.Get(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		encoded, err := json.Marshal(got.Workflow.Nodes)
		if err != nil {
			t.Fatal(err)
		}
		var decoded []NodeDTO
		if err := json.Unmarshal(encoded, &decoded); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(decoded[1].VideoInputOverride, nodes[1].VideoInputOverride) {
			t.Fatal("独立输入未持久化")
		}
	}
	save()
	first := runToEnd(t, svc, id)
	if first.Status != "done" {
		t.Fatalf("执行失败: %+v", first)
	}
	prompts := map[string]bool{(<-gen.calls).Prompt: true, (<-gen.calls).Prompt: true}
	if !prompts[edit] || !prompts[nodes[0].Input] {
		t.Fatal("视频修改影响了兄弟任务或未用于生成")
	}
	if first.States["source"].Output != nodes[0].Input || first.States["ordinary"].Output != nodes[0].Input {
		t.Fatal("上游或非视频任务内容被修改")
	}
	// 清空后的单块运行也不能回落旧正文，保留其他任务的历史产物。
	empty := ""
	nodes[1].VideoInputOverride = &empty
	save()
	rid, err := svc.StartRun(ctx, id, "edited", "single")
	if err != nil {
		t.Fatal(err)
	}
	second := waitRunEnd(t, svc, id, rid)
	if second.Status != "done" {
		t.Fatalf("清空运行失败: %+v", second)
	}
	if req := <-gen.calls; req.Prompt != "" {
		t.Fatal("主动清空被回落到上游")
	}
	for _, other := range []string{"source", "sibling", "ordinary"} {
		if !reflect.DeepEqual(second.States[other], first.States[other]) {
			t.Fatalf("单块修改影响 %s", other)
		}
	}
	// 上游后来变化仍不覆盖本块；恢复操作删除独立字段后重新跟随。
	nodes[0].Input = "更新后的上游原文"
	nodes[1].VideoInputOverride = &edit
	save()
	third := runToEnd(t, svc, id)
	if third.Status != "done" {
		t.Fatalf("更新上游后失败: %+v", third)
	}
	prompts = map[string]bool{(<-gen.calls).Prompt: true, (<-gen.calls).Prompt: true}
	if !prompts[edit] || !prompts[nodes[0].Input] {
		t.Fatal("更新上游覆盖了视频独立输入")
	}
	nodes[1].VideoInputOverride = nil
	save()
	rid, err = svc.StartRun(ctx, id, "edited", "single")
	if err != nil {
		t.Fatal(err)
	}
	if run := waitRunEnd(t, svc, id, rid); run.Status != "done" {
		t.Fatalf("恢复运行失败: %+v", run)
	}
	if req := <-gen.calls; req.Prompt != nodes[0].Input {
		t.Fatal("恢复后未使用最新上游")
	}
}

func TestVideoInputOverrideResolvesEditedReferences(t *testing.T) {
	ctx, svc := testWorkflowContext(), newTestService(t)
	user, _ := ctxutil.CurrentUser(ctx)
	svc.assets = &referenceAssetReader{owner: user.ID}
	svc.assetSink = &versionAssetSink{}
	gen := &capturingReferenceVideo{}
	svc.resolveVideo = func(string) videoGenerator { return gen }
	detail, err := svc.Create(ctx, "视频修改引用")
	if err != nil {
		t.Fatal(err)
	}
	edit := "让{{参考图:dog}}跳舞"
	nodes := []NodeDTO{
		{ID: "source", IO: true, Input: "旧提示词 {{参考图:missing}}"},
		{ID: "video", Role: roleVideo, Model: "test", VideoInputOverride: &edit, Video: &VideoParamsDTO{Mode: "omni"}, Attachments: []AttachmentDTO{{AssetID: "dog", Name: "小狗.png", Kind: "img"}}},
	}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "视频修改引用", Nodes: nodes, Edges: []EdgeDTO{{From: "source", To: "video"}}}); err != nil {
		t.Fatal(err)
	}
	run := runToEnd(t, svc, detail.Workflow.ID)
	if run.Status != "done" || gen.calls != 1 || gen.req.Prompt != "让【图片1】跳舞" || len(gen.req.Images) != 1 || gen.req.Images[0].AssetID != "dog" {
		t.Fatalf("修改后的引用未正确用于生成: %+v / %+v", run, gen.req)
	}
	if run.States["source"].Output != nodes[0].Input {
		t.Fatal("引用替换污染上游")
	}
}
