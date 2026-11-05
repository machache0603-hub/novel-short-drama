package app

import (
	"context"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
)

const sceneImageRequest = "生成图片:根据{{任务:scenes:场景资料}}里面的描述，给每个场景生成16:9的场景图，命名使用对应的name字段"
const scenePlan = `{"canvasAction":"create-nodes","nodes":[{"role":"image","title":"旧书店","prompt":"雨夜的旧书店，暖色灯光","aspectRatio":"1:1"},{"role":"image","title":"天台","prompt":"清晨城市天台","aspectRatio":"16:9"}]}`

func TestCanvasImageIntentAndStructuredResult(t *testing.T) {
	if canvasRequestOf(NodeDTO{Input: sceneImageRequest}) == "" {
		t.Fatal("user's request not recognized")
	}
	for _, input := range []string{"总结{{任务:scenes:生成图片资料}}", "请生成图片提示词", "不要创建图片任务块", "不要生成图片任务，只写说明", "不要生成图片，只输出文字", "总结{{附件:生图说明.txt}}"} {
		if got := canvasRequestOf(NodeDTO{Input: input}); got != "" {
			t.Fatalf("ordinary task activated planner: %s", input)
		}
	}
	if got := canvasRequestOf(NodeDTO{Input: "写一首诗", Instr: "生成图片"}); got != "" {
		t.Fatal("stale instr authorized generation")
	}
	g := taskTextGenerator{canvasRequest: sceneImageRequest}
	result, err := g.canvasResult(contract.ResultDTO{Output: scenePlan}, nil, "")
	if err != nil || len(result.CanvasNodes) != 2 {
		t.Fatal(result, err)
	}
	for _, node := range result.CanvasNodes {
		if node.AspectRatio != "16:9" {
			t.Fatal("explicit ratio lost", node)
		}
	}
	for _, text := range []string{"我不能生成图片，但以下是提示词", `{"scenes":[{"name":"旧书店","description":"不应本地猜测任务"}]}`, `{"canvasAction":"create-nodes","nodes":[]}`, `{"canvasAction":"error","message":"场景超过12个，请分批处理"}`} {
		result, err := g.canvasResult(contract.ResultDTO{Output: text}, nil, `[{"name":"假场景","description":"不能从输入静默凑节点"}]`)
		if err == nil || len(result.CanvasNodes) != 0 {
			t.Fatalf("invalid output treated as success: %s", text)
		}
	}
}

type scenePlanner struct {
	calls atomic.Int32
	got   chan string
}

func (*scenePlanner) Name() string { return "test-planner" }
func (p *scenePlanner) Generate(_ context.Context, instruction, input string) (string, int, error) {
	p.calls.Add(1)
	if !strings.Contains(instruction, "canvasAction") || !strings.Contains(input, "雨夜旧书店") {
		return "", 0, fmt.Errorf("planning context missing")
	}
	p.got <- input
	return scenePlan, 10, nil
}

type sceneImageGenerator struct {
	calls chan imagegen.RequestDTO
	gate  <-chan struct{}
}

func (g sceneImageGenerator) Generate(ctx context.Context, request imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	g.calls <- request
	select {
	case <-g.gate:
	case <-ctx.Done():
		return imagegen.MediaDTO{}, ctx.Err()
	}
	return imagegen.MediaDTO{Name: "场景.png", Mime: "image/png", Data: []byte("test-image")}, nil
}
func TestTextAndUniversalCreateNamedScenesAndAutoGenerate(t *testing.T) {
	for _, role := range []string{"work", "universal"} {
		t.Run(role, func(t *testing.T) {
			// This planner emits only a ratio, so it uses the model's default 1K
			// tier. The translated b/ adapter accepts 1K widescreen; direct GPT
			// is separately tested below to reject it instead of silently upsizing.
			const imageModel = "b/gpt-image-2"
			p := &scenePlanner{got: make(chan string, 1)}
			s := newTestServiceWith(t, p)
			ctx := testWorkflowContext()
			s.routes = &routeRegistry{Groups: []modelRoute{{Name: "图片模型", Kind: "image", Model: imageModel, Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
			s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "test", Enabled: true, Models: []string{imageModel}}}}
			s.assets = &imageTestAssets{}
			s.assetSink = &versionAssetSink{}
			requests := make(chan imagegen.RequestDTO, 4)
			gate := make(chan struct{})
			s.imageFactory = func(string, string) (imagegen.Generator, error) { return sceneImageGenerator{requests, gate}, nil }
			detail, _ := s.Create(ctx, "场景自动生图")
			nodes := []NodeDTO{{ID: "scenes", IO: true, Role: "input", Input: `[{"name":"旧书店","description":"雨夜旧书店"},{"name":"天台","description":"清晨城市天台"}]`}, {ID: "planner", Role: role, Input: sceneImageRequest}, {ID: "unrelated", Role: "work", Input: "不应该运行"}}
			edges := []EdgeDTO{{From: "scenes", To: "planner"}}
			if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "场景自动生图", Nodes: nodes, Edges: edges}); err != nil {
				t.Fatal(err)
			}
			// Prepare referenced upstream independently, then run only the requested planner.
			rid, err := s.StartRun(ctx, detail.Workflow.ID, "scenes", "single")
			if err != nil {
				t.Fatal(err)
			}
			waitRunEnd(t, s, detail.Workflow.ID, rid)
			rid, err = s.StartRun(ctx, detail.Workflow.ID, "planner", "single")
			if err != nil {
				t.Fatal(err)
			}
			run := waitRunEnd(t, s, detail.Workflow.ID, rid)
			if run.Status != "done" || p.calls.Load() != 1 || run.States["unrelated"].Status != "idle" {
				t.Fatalf("unexpected run: %+v", run)
			}
			for i := 0; i < 2; i++ {
				select {
				case request := <-requests:
					if request.AspectRatio != "16:9" {
						t.Fatal("wrong paid request ratio", request)
					}
				case <-time.After(time.Second):
					t.Fatal("image not automatically submitted")
				}
			}
			loaded, err := s.Get(ctx, detail.Workflow.ID)
			if err != nil {
				t.Fatal(err)
			}
			plans := []NodeDTO{}
			for _, n := range loaded.Workflow.Nodes {
				if n.CanvasActionFor == "planner" {
					plans = append(plans, n)
				}
			}
			if len(plans) != 2 || plans[0].Title != "旧书店" || plans[1].Title != "天台" {
				t.Fatal("names lost", plans)
			}
			for _, n := range plans {
				if n.Model != "route-image:"+imageModel || n.Image.AspectRatio != "16:9" {
					t.Fatal("image parameters missing", n)
				}
			}
			if err := s.generateImage(ctx, detail.Workflow.ID, plans[0].ID, rid); err != nil {
				t.Fatal(err)
			}
			// An old autosave must not delete server-created image nodes.
			if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "旧草稿", Nodes: nodes, Edges: edges}); err != nil {
				t.Fatal(err)
			}
			again, _ := s.Get(ctx, detail.Workflow.ID)
			if len(again.Workflow.Nodes) != 5 {
				t.Fatal("autosave erased planned nodes")
			}
			close(gate)
			for _, plan := range plans {
				deadline := time.Now().Add(2 * time.Second)
				for {
					n, e := s.ImageGeneration(ctx, detail.Workflow.ID, plan.ID)
					if e != nil {
						t.Fatal(e)
					}
					if n.ImageGeneration.Status == "succeeded" {
						if len(n.ImageHistory) != 1 || n.ImageHistory[0].Params.AspectRatio != "16:9" {
							t.Fatal("history mismatch")
						}
						break
					}
					if time.Now().After(deadline) {
						t.Fatal("image did not finish")
					}
					time.Sleep(time.Millisecond)
				}
			}
			if len(requests) != 0 {
				t.Fatal("duplicate image request")
			}
			if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "明确删除", Nodes: nodes, Edges: edges, DeletedNodeIDs: []string{plans[0].ID, plans[1].ID}}); err != nil {
				t.Fatal(err)
			}
			final, _ := s.Get(ctx, detail.Workflow.ID)
			if len(final.Workflow.Nodes) != 3 {
				t.Fatal("explicit deletion broken")
			}
		})
	}
}

func TestGPTInvalidOneKSizesRejectBeforeBillingAndKeepPlannedNodes(t *testing.T) {
	for _, model := range []string{"gpt-image-2", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"} {
		t.Run(model, func(t *testing.T) {
			s := newTestService(t)
			s.routes = &routeRegistry{Groups: []modelRoute{{Name: "GPT 图片", Kind: "image", Model: model, Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
			s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "test", Enabled: true, Models: []string{model}}}}
			s.assets, s.assetSink = &imageTestAssets{}, &versionAssetSink{}
			billing := &recordingBilling{completed: make(chan billingCompletion, 1)}
			s.billing = billing
			s.imageFactory = func(string, string) (imagegen.Generator, error) {
				t.Fatal("impossible GPT size reached upstream generator")
				return nil, nil
			}
			ctx := testWorkflowContext()
			detail, err := s.Create(ctx, "GPT 尺寸预检")
			if err != nil {
				t.Fatal(err)
			}
			prompt := "生成场景图"
			source := NodeDTO{ID: "planner", Role: "work", Input: sceneImageRequest}
			nodes := []NodeDTO{source}
			for i, ratio := range []string{"16:9", "9:16", "21:9"} {
				nodes = append(nodes, NodeDTO{ID: fmt.Sprintf("image-%d", i), Role: roleImage, IO: true, Model: "route-image:" + model, Image: &ImageConfigDTO{Prompt: &prompt, Resolution: "1K", AspectRatio: ratio}})
			}
			if err = s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "GPT 尺寸预检", Nodes: nodes}); err != nil {
				t.Fatal(err)
			}
			for _, node := range nodes[1:] {
				if err = s.GenerateImage(ctx, detail.Workflow.ID, node.ID); err == nil || !strings.Contains(err.Error(), "2K") {
					t.Fatal("impossible request not rejected with actionable size message", err)
				}
				stored, loadErr := s.ImageGeneration(ctx, detail.Workflow.ID, node.ID)
				if loadErr != nil || billing.begun != "" || stored.ImageGeneration != nil || stored.Image.Resolution != "1K" || stored.Image.AspectRatio != node.Image.AspectRatio {
					t.Fatal("invalid size charged, enqueued, or silently changed", stored, loadErr)
				}
			}
			ids, err := s.persistCanvasNodes(ctx, detail.Workflow.ID, "size-check", source, []contract.CanvasNodeDTO{{Role: "image", Title: "旧书店", Prompt: "雨夜旧书店", AspectRatio: "16:9"}})
			if err != nil || len(ids) != 1 {
				t.Fatal(ids, err)
			}
			count, err := s.submitCanvasImages(ctx, detail.Workflow.ID, "size-check", ids)
			if err == nil || count != 0 || !strings.Contains(err.Error(), "2K") || billing.begun != "" {
				t.Fatal("AI plan silently submitted or upsized default 1K", count, err)
			}
			stored, err := s.ImageGeneration(ctx, detail.Workflow.ID, ids[0])
			if err != nil || stored.Title != "旧书店" || stored.Image.Resolution != "" || stored.Image.AspectRatio != "16:9" || stored.ImageGeneration == nil || stored.ImageGeneration.Status != "failed" || !strings.Contains(stored.ImageGeneration.Error, "自动生成未提交") {
				t.Fatal("rejected planned task was lost or silently changed", stored, err)
			}
		})
	}
}

func TestCanvasImagesWithoutModelKeepFailedNodes(t *testing.T) {
	s := newTestServiceWith(t, &scenePlanner{got: make(chan string, 1)})
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "未配置模型")
	if err != nil {
		t.Fatal(err)
	}
	source := NodeDTO{ID: "planner", Role: "work", Input: sceneImageRequest}
	if err = s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "未配置模型", Nodes: []NodeDTO{source}}); err != nil {
		t.Fatal(err)
	}
	ids, err := s.persistCanvasNodes(ctx, detail.Workflow.ID, "test", source, []contract.CanvasNodeDTO{{Role: "image", Title: "旧书店", Prompt: "雨夜旧书店", AspectRatio: "16:9"}})
	if err != nil {
		t.Fatal(err)
	}
	count, err := s.submitCanvasImages(ctx, detail.Workflow.ID, "test", ids)
	if err == nil || count != 0 {
		t.Fatal("missing model silently succeeded", count, err)
	}
	loaded, err := s.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(loaded.Workflow.Nodes) != 2 {
		t.Fatal("failed plan lost")
	}
	n := loaded.Workflow.Nodes[1]
	if n.ImageGeneration == nil || n.ImageGeneration.Status != "failed" || n.ImageGeneration.Error == "" {
		t.Fatal("missing visible failure", n)
	}
}
