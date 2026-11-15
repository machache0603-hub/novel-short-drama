package app

import (
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	imagegen "backend/internal/modules/workflow/internal/task/image"
)

// TestImagePerfIndependentPaths 测量新独立入口：受理、按节点状态、增量结果读取，以及受理时的锁等待。
func TestImagePerfIndependentPaths(t *testing.T) {
	if os.Getenv("IMAGE_PERF") != "1" {
		t.Skip("set IMAGE_PERF=1 to measure")
	}
	ctx := testWorkflowContext()
	for _, size := range perfSizes() {
		s, g, assets := perfService(t)
		const targets = 10
		nodes, edges := perfCanvas(size, targets)
		wf := perfSeed(t, s, nodes, edges)
		root := s.repo.(*fsRepository).Root()
		repo := s.repo.(nodeImageRepository)
		request := func(i int, suffix string) domain.NodeImageSubmissionRequest {
			id := fmt.Sprintf("target_%d", i)
			draft, err := repo.LoadNodeDraft(ctx, wf, id)
			if err != nil {
				t.Fatal(err)
			}
			context, err := repo.LoadNodeImageContext(ctx, wf, id)
			if err != nil {
				t.Fatal(err)
			}
			inputs := []domain.NodeVideoInputDraft{}
			for _, edge := range context.Edges {
				source := context.Nodes[edge.From]
				source.ImageGeneration, source.ResultHistory = nil, nil
				inputs = append(inputs, domain.NodeVideoInputDraft{Node: source, BaseRevision: source.TaskRevision})
			}
			node := draft.Node
			node.ImageGeneration, node.ImageHistory = nil, nil
			return domain.NodeImageSubmissionRequest{SubmissionID: fmt.Sprintf("perf_%s_%d_%s", id, size, suffix), Node: node, BaseRevision: draft.Node.TaskRevision, Inputs: inputs, Edges: context.Edges}
		}
		requests := make([]domain.NodeImageSubmissionRequest, targets)
		for i := range requests {
			requests[i] = request(i, "a")
		}
		requestBytes, _ := json.Marshal(requests[0])
		diskBefore := perfDiskSnapshot(root)
		submit := perfMeasure(targets, func(i int) {
			dto, err := s.SubmitNodeImage(ctx, wf, fmt.Sprintf("target_%d", i), requests[i])
			if err != nil || dto.Status != "accepted" {
				t.Fatalf("perf submit: %+v %v", dto, err)
			}
		})
		submit.DiskWritten = float64(perfDiskWritten(diskBefore, perfDiskSnapshot(root))) / targets
		ids := []string{"target_0"}
		var stateBytes []byte
		status := perfMeasure(200, func(i int) {
			states, err := s.NodeImageStates(ctx, wf, ids)
			if err != nil || len(states) != 1 {
				t.Fatal(err)
			}
			if i == 0 {
				stateBytes, _ = json.Marshal(states)
			}
		})
		all := make([]string, targets)
		for i := range all {
			all[i] = fmt.Sprintf("target_%d", i)
		}
		batch := perfMeasure(200, func(int) {
			if _, err := s.NodeImageStates(ctx, wf, all); err != nil {
				t.Fatal(err)
			}
		})
		close(g.gate)
		for i := 0; i < targets; i++ {
			waitImageState(t, s, wf, fmt.Sprintf("target_%d", i), "succeeded")
		}
		node, _ := s.loadImageNode(ctx, wf, "target_0")
		var resultBytes []byte
		result := perfMeasure(200, func(i int) {
			r, err := s.NodeImageResult(ctx, wf, "target_0", node.ImageGeneration.ID)
			if err != nil {
				t.Fatal(err)
			}
			if i == 0 {
				resultBytes, _ = json.Marshal(r)
			}
		})
		// 热路径结果发布：运行状态由节点增量写入（不经整图保存），计时只覆盖发布本身。
		warm := make([]float64, 0, 30)
		var warmDisk int64
		for i := 0; i < 30; i++ {
			job := fmt.Sprintf("img_perfwarm%04d", i)
			if _, err := s.updateImageNode(ctx, wf, "target_1", func(n *NodeDTO) (bool, error) {
				n.ImageGeneration = &ImageGenerationDTO{ID: job, Status: "running", Phase: "publishing", Progress: 95, ProgressKind: "stage"}
				return true, nil
			}); err != nil {
				t.Fatal(err)
			}
			before := perfDiskSnapshot(root)
			r := domain.ImageDelivery{ID: job, OwnerID: 1, WorkflowID: wf, NodeID: "target_1", Title: "perf", Version: ImageVersionDTO{ID: job, Source: "generated", CreatedAt: nowStr(), Prompt: "perf"},
				Attachment: &AttachmentDTO{AssetID: "warm_" + job, Name: "perf.png", Kind: "img", Mime: "image/png", Size: 4}}
			start := time.Now()
			if err := s.publishImageDelivery(ctx, r); err != nil {
				t.Fatal(err)
			}
			warm = append(warm, float64(time.Since(start).Nanoseconds())/1e6)
			warmDisk += perfDiskWritten(before, perfDiskSnapshot(root))
		}
		sort.Float64s(warm)
		warmPublish := perfStats{Count: 30, P50ms: warm[15], P95ms: warm[28], MaxMs: warm[29], DiskWritten: float64(warmDisk) / 30}
		// 锁等待：新入口在锁外读取慢速参考图（100ms），同画布另一节点的进度写入不再等待。
		assets.mu.Lock()
		assets.slow = 100 * time.Millisecond
		assets.mu.Unlock()
		g2 := perfGenerator{gate: make(chan struct{})}
		s.imageFactory = func(string, string) (imagegen.Generator, error) { return g2, nil }
		perfSetJob(t, s, wf, "target_2", "img_perfwait")
		slow := request(3, "slow")
		done := make(chan struct{})
		go func() {
			_, _ = s.SubmitNodeImage(ctx, wf, "target_3", slow)
			close(done)
		}()
		time.Sleep(20 * time.Millisecond)
		waits := []float64{}
		for i := 0; i < 5; i++ {
			start := time.Now()
			s.updateImageNotice(ctx, wf, "target_2", "img_perfwait", []string{"service_connection", "submission_unknown"}[i%2])
			waits = append(waits, float64(time.Since(start).Microseconds())/1000)
		}
		<-done
		close(g2.gate)
		sort.Float64s(waits)
		perfRecord(t, "independent", size, map[string]any{"submissionRequestBytes": len(requestBytes), "independentSubmit": submit, "nodeStatus": status, "nodeStatusResponseBytes": len(stateBytes),
			"batchStatus10": batch, "resultRead": result, "warmResultPublish": warmPublish, "resultResponseBytes": len(resultBytes), "otherNodeWriteDuringSlowSubmitMs": waits[len(waits)/2]})
	}
}
