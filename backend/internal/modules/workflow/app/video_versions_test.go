package app

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"sync/atomic"
	"testing"
)

type versionCaptureGen struct{ calls chan videoRequest }

func (g *versionCaptureGen) Name() string { return "版本隔离测试" }
func (g *versionCaptureGen) GenerateVideo(_ context.Context, req videoRequest) (mediaOutput, int, error) {
	if req.Prompt == "父版本失败" {
		return mediaOutput{}, 0, fmt.Errorf("测试父版本失败")
	}
	g.calls <- req
	return mediaOutput{Mime: "image/gif", Data: []byte{7}}, 1, nil
}

func TestVideoVersionUsesSnapshotEvenWhenParentFails(t *testing.T) {
	ctx, svc := testWorkflowContext(), newTestService(t)
	gen := &versionCaptureGen{calls: make(chan videoRequest, 4)}
	svc.assetSink = &versionAssetSink{}
	svc.resolveVideo = func(string) videoGenerator { return gen }
	detail, err := svc.Create(ctx, "版本输入隔离")
	if err != nil {
		t.Fatal(err)
	}
	id := detail.Workflow.ID
	nodes := []NodeDTO{
		{ID: "parent", Role: roleVideo, Model: "mock", Input: "父版本失败"},
		{ID: "version", Role: roleVideo, Model: "mock", Input: "生成时的输入快照", Video: &VideoParamsDTO{DurationSec: 8}},
	}
	edges := []EdgeDTO{{From: "parent", To: "version", Kind: "version"}}
	if err := svc.Save(ctx, id, SaveReq{Name: "版本输入隔离", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	runScopeToEnd(t, svc, id, "parent", "single")
	run := runScopeToEnd(t, svc, id, "version", "single")
	if run.States["parent"].Status != "failed" || run.States["version"].Status != "done" {
		t.Fatalf("版本关联不应继承父版本失败状态: %+v", run.States)
	}
	req := <-gen.calls
	if req.Prompt != "生成时的输入快照" || req.Params.DurationSec != 8 {
		t.Fatalf("快照未用于生成: %+v", req)
	}
	nodes[1].Input = "用户修改后的输入"
	if err := svc.Save(ctx, id, SaveReq{Name: "版本输入隔离", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	rid, err := svc.StartRun(ctx, id, "version", "single")
	if err != nil {
		t.Fatal(err)
	}
	updated := waitRunEnd(t, svc, id, rid)
	if updated.States["version"].Status != "done" || !reflect.DeepEqual(updated.States["parent"], run.States["parent"]) {
		t.Fatal("新版本重跑改动了父版本结果")
	}
	if req := <-gen.calls; req.Prompt != "用户修改后的输入" {
		t.Fatal("新版本编辑内容未生效")
	}
	// 普通数据连线仍要求真实上游完成，不能借版本功能绕过。
	edges[0].Kind = ""
	if err := svc.Save(ctx, id, SaveReq{Name: "版本输入隔离", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.StartRun(ctx, id, "version", "single"); !errors.Is(err, ErrNoReusableRun) {
		t.Fatalf("普通上游校验被绕过: %v", err)
	}
}

func TestVideoVersionEdgeDoesNotExpandDownstreamRun(t *testing.T) {
	f := workflowFile{Workflow: WorkflowDTO{Nodes: []NodeDTO{{ID: "parent", Role: roleVideo}, {ID: "version", Role: roleVideo}, {ID: "output"}}, Edges: []EdgeDTO{{From: "parent", To: "version", Kind: "version"}, {From: "parent", To: "output"}}}}
	retained, err := retainedRunStates(f, "parent", "downstream")
	if err != nil {
		t.Fatal(err)
	}
	if len(retained) != 1 || retained["version"].Status != "idle" {
		t.Fatalf("版本关联扩大了执行范围: %+v", retained)
	}
}

type versionAssetSink struct{ count atomic.Int32 }

func (s *versionAssetSink) SaveAsset(_ context.Context, _ string, name string, _ []byte) (string, string, error) {
	return fmt.Sprintf("as_version_%d", s.count.Add(1)), name, nil
}

// 每次仅运行新增的视频块；即使运行历史超过保留条数，画布上各版本的资产仍可从最新状态恢复。
func TestVideoVersionsKeepEveryAssetAfterHistoryPruning(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	sink, gen := &versionAssetSink{}, &fakeVideoGen{}
	svc.assetSink = sink
	svc.resolveVideo = func(string) videoGenerator { return gen }
	detail, err := svc.Create(ctx, "视频版本历史")
	if err != nil {
		t.Fatal(err)
	}
	id := detail.Workflow.ID
	source := NodeDTO{ID: "video-1", Title: "视频生成", Role: roleVideo, Model: "mock", Video: &VideoParamsDTO{DurationSec: 5, AspectRatio: "16:9"}}
	nodes := []NodeDTO{{ID: "input", IO: true, Input: "一只泰迪在客厅跳舞"}, source, {ID: "output", IO: true}}
	edges := []EdgeDTO{{From: "input", To: "video-1"}, {From: "video-1", To: "output"}}
	if err := svc.Save(ctx, id, SaveReq{Name: "视频版本历史", Nodes: nodes, Edges: edges}); err != nil {
		t.Fatal(err)
	}
	first := runToEnd(t, svc, id)
	if first.Status != "done" || first.States[source.ID].OutputAssetID != "as_version_1" {
		t.Fatalf("首次视频生成失败: %+v", first)
	}
	previous := first.States
	for version := 2; version <= maxRunHistory+3; version++ {
		copy := source
		copy.ID, copy.Title = fmt.Sprintf("video-%d", version), fmt.Sprintf("视频生成 · 版本 %d", version)
		copy.Input = first.States["input"].Output
		nodes = append(nodes, copy)
		edges = append(edges, EdgeDTO{From: fmt.Sprintf("video-%d", version-1), To: copy.ID, Kind: "version"})
		if err := svc.Save(ctx, id, SaveReq{Name: "视频版本历史", Nodes: nodes, Edges: edges}); err != nil {
			t.Fatal(err)
		}
		rid, err := svc.StartRun(ctx, id, copy.ID, "single")
		if err != nil {
			t.Fatal(err)
		}
		run := waitRunEnd(t, svc, id, rid)
		if run.Status != "done" || run.States[copy.ID].OutputAssetID != fmt.Sprintf("as_version_%d", version) {
			t.Fatalf("新版本未独立生成: %+v", run.States[copy.ID])
		}
		for nodeID, state := range previous {
			if !reflect.DeepEqual(run.States[nodeID], state) {
				t.Fatalf("版本 %d 覆盖了原节点 %s 的结果", version, nodeID)
			}
		}
		if gen.prompt != first.States["input"].Output || gen.params.DurationSec != 5 || gen.params.AspectRatio != "16:9" {
			t.Fatal("新版本未沿用相同的上游输入和参数")
		}
		previous = run.States
	}
	loaded, err := svc.loadLatest(ctx, id)
	if err != nil || loaded.LastRun == nil || !reflect.DeepEqual(loaded.LastRun.States, previous) {
		t.Fatalf("重新读取工作流丢失了视频版本: %v", err)
	}
	if !reflect.DeepEqual(loaded.Workflow.Edges, edges) {
		t.Fatal("重新读取后丢失原视频到新版本的连线类型")
	}
	if len(loaded.Workflow.Nodes) != maxRunHistory+5 || sink.count.Load() != int32(maxRunHistory+3) {
		t.Fatal("生成时重复运行了历史视频或丢失了任务块")
	}
}
