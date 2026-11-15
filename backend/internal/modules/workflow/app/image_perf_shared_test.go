package app

// 性能对照夹具：只使用基线与当前代码都存在的接口，可原样复制到开工基线运行。
// 需显式设置 IMAGE_PERF=1；结果写入 IMAGE_PERF_OUT 指定的 JSON（逐次运行追加）。

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	imagegen "backend/internal/modules/workflow/internal/task/image"
)

type perfGenerator struct{ gate chan struct{} }

func (g perfGenerator) Generate(ctx context.Context, _ imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	select {
	case <-g.gate:
	case <-ctx.Done():
		return imagegen.MediaDTO{}, ctx.Err()
	}
	return imagegen.MediaDTO{Name: "perf.png", Mime: "image/png", Data: []byte("perf")}, nil
}

type perfAssets struct {
	mu    sync.Mutex
	slow  time.Duration
	bytes map[string][]byte
}

func (a *perfAssets) ReadAsset(_ context.Context, id string) (AssetFile, error) {
	a.mu.Lock()
	data, ok := a.bytes[id]
	if !ok {
		img := image.NewRGBA(image.Rect(0, 0, 8, 8))
		img.Set(0, 0, color.RGBA{byte(len(id)), byte(len(a.bytes)), 7, 255})
		var buf bytes.Buffer
		_ = png.Encode(&buf, img)
		data = buf.Bytes()
		a.bytes[id] = data
	}
	slow := a.slow
	a.mu.Unlock()
	if slow > 0 {
		time.Sleep(slow)
	}
	return AssetFile{Name: id + ".png", Mime: "image/png", Data: data}, nil
}

func perfService(t *testing.T) (*service, perfGenerator, *perfAssets) {
	t.Helper()
	s := newTestService(t)
	s.routes = &routeRegistry{Groups: []modelRoute{{Name: "image", Kind: "image", Model: "gpt-image-2", Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
	s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "test", Enabled: true, Models: []string{"gpt-image-2"}}}}
	assets := &perfAssets{bytes: map[string][]byte{}}
	s.assets, s.assetSink = assets, &versionAssetSink{}
	g := perfGenerator{gate: make(chan struct{})}
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return g, nil }
	t.Cleanup(func() { s.imageDeliveryCancel(); s.imageDeliveryWG.Wait() })
	return s, g, assets
}

// perfCanvas 构造真实规模画布：图片块带多版历史与提示词，文字块带正文与结果，另有视频块；
// targets 个独立目标图片块各连两个参考来源。
func perfCanvas(nodes, targets int) ([]NodeDTO, []EdgeDTO) {
	text := strings.Repeat("分镜描写与人物动作，", 60)
	out, edges := []NodeDTO{}, []EdgeDTO{}
	imageVersion := func(id string, i int) ImageVersionDTO {
		prompt := strings.Repeat("提示词片段", 40)
		return ImageVersionDTO{ID: fmt.Sprintf("%s_v%d", id, i), Source: "generated", CreatedAt: "2026-11-15T00:00:00Z", Prompt: prompt, Model: "managed-image:p:gpt-image-2",
			Attachment: AttachmentDTO{AssetID: fmt.Sprintf("asset_%s_%d", id, i), Name: id + ".png", Kind: "img", Mime: "image/png", Size: 1024}}
	}
	imageNode := func(id string) NodeDTO {
		n := NodeDTO{ID: id, Title: id, Role: roleImage, IO: true, Model: "managed-image:p:gpt-image-2"}
		for i := 0; i < 4; i++ {
			n.ImageHistory = append(n.ImageHistory, imageVersion(id, i))
		}
		n.ImageCurrentID = n.ImageHistory[3].ID
		n.Attachments = []AttachmentDTO{n.ImageHistory[3].Attachment}
		prompt := text[:300]
		n.Image = &ImageConfigDTO{Prompt: &prompt, AspectRatio: "1:1", Resolution: "1K"}
		return n
	}
	for i := 0; len(out) < nodes-targets*3; i++ {
		switch i % 3 {
		case 0:
			out = append(out, imageNode(fmt.Sprintf("img_%d", i)))
		case 1:
			n := NodeDTO{ID: fmt.Sprintf("text_%d", i), Title: "文字", Role: "work", Model: "user:text", Input: text}
			n.ResultHistory = []NodeResultDTO{{ID: fmt.Sprintf("r_%d", i), RunID: "run", CreatedAt: "2026-11-15T00:00:00Z", State: NodeRunDTO{Status: "done", Output: text + text}}}
			out = append(out, n)
		default:
			out = append(out, NodeDTO{ID: fmt.Sprintf("video_%d", i), Title: "视频", Role: roleVideo, Model: "managed:p:video", Input: text[:400]})
		}
		if i > 0 && i%3 == 1 {
			edges = append(edges, EdgeDTO{From: out[len(out)-2].ID, To: out[len(out)-1].ID})
		}
	}
	for i := 0; i < targets; i++ {
		target, a, b := imageNode(fmt.Sprintf("target_%d", i)), imageNode(fmt.Sprintf("src_a_%d", i)), imageNode(fmt.Sprintf("src_b_%d", i))
		target.ImageHistory, target.ImageCurrentID, target.Attachments = nil, "", nil
		out = append(out, target, a, b)
		edges = append(edges, EdgeDTO{From: a.ID, To: target.ID}, EdgeDTO{From: b.ID, To: target.ID})
	}
	return out, edges
}

func perfSeed(t *testing.T, s *service, nodes []NodeDTO, edges []EdgeDTO) string {
	t.Helper()
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "perf")
	if err != nil {
		t.Fatal(err)
	}
	f, err := s.loadDefinition(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.Workflow.Nodes, f.Workflow.Edges = nodes, edges
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
	return detail.Workflow.ID
}

// perfSetJob 只为夹具写入运行状态（计时之外），两版代码共用整图写入以保证一致。
func perfSetJob(t *testing.T, s *service, wf, node, job string) {
	t.Helper()
	ctx := testWorkflowContext()
	f, err := s.loadDefinition(ctx, wf)
	if err != nil {
		t.Fatal(err)
	}
	for i := range f.Workflow.Nodes {
		if f.Workflow.Nodes[i].ID == node {
			f.Workflow.Nodes[i].ImageGeneration = &ImageGenerationDTO{ID: job, Status: "running", Phase: "publishing", Progress: 95, ProgressKind: "stage"}
		}
	}
	if err := s.storeDefinition(ctx, f); err != nil {
		t.Fatal(err)
	}
}

type perfStats struct {
	Count       int     `json:"count"`
	MeanMs      float64 `json:"meanMs"`
	P50ms       float64 `json:"p50Ms"`
	P95ms       float64 `json:"p95Ms"`
	MaxMs       float64 `json:"maxMs"`
	AllocsPerOp float64 `json:"allocsPerOp"`
	BytesPerOp  float64 `json:"allocBytesPerOp"`
	DiskWritten float64 `json:"diskBytesWrittenPerOp,omitempty"`
}

func perfMeasure(n int, op func(int)) perfStats {
	durations := make([]float64, 0, n)
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	begin := time.Now()
	for i := 0; i < n; i++ {
		start := time.Now()
		op(i)
		durations = append(durations, float64(time.Since(start).Nanoseconds())/1e6)
	}
	total := time.Since(begin)
	runtime.ReadMemStats(&after)
	sort.Float64s(durations)
	pick := func(q float64) float64 { return durations[min(len(durations)-1, int(q*float64(len(durations))))] }
	return perfStats{Count: n, MeanMs: float64(total.Nanoseconds()) / 1e6 / float64(n), P50ms: pick(0.5), P95ms: pick(0.95), MaxMs: durations[len(durations)-1],
		AllocsPerOp: float64(after.Mallocs-before.Mallocs) / float64(n), BytesPerOp: float64(after.TotalAlloc-before.TotalAlloc) / float64(n)}
}

// perfDiskSnapshot 记录数据目录中每个文件的大小与修改时间，用于估算每次操作写入的字节数。
func perfDiskSnapshot(root string) map[string][2]int64 {
	out := map[string][2]int64{}
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		info, e := d.Info()
		if e == nil {
			out[path] = [2]int64{info.Size(), info.ModTime().UnixNano()}
		}
		return nil
	})
	return out
}

func perfDiskWritten(before, after map[string][2]int64) int64 {
	total := int64(0)
	for path, value := range after {
		if old, ok := before[path]; !ok || old != value {
			total += value[0]
		}
	}
	return total
}

func perfRecord(t *testing.T, label string, nodes int, data map[string]any) {
	t.Helper()
	data["label"], data["nodes"] = label, nodes
	encoded, _ := json.Marshal(data)
	t.Logf("PERF %s", encoded)
	if out := os.Getenv("IMAGE_PERF_OUT"); out != "" {
		f, err := os.OpenFile(out, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		_, _ = f.Write(append(encoded, '\n'))
	}
}

func perfSizes() []int { return []int{30, 180, 600} }

// TestImagePerfSharedPaths 测量两版代码都具备的入口：旧接口受理、旧状态读取、进度写入、结果发布与锁等待。
func TestImagePerfSharedPaths(t *testing.T) {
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
		stored, _ := s.loadDefinition(ctx, wf)
		canvasBytes, _ := json.Marshal(stored.Workflow)

		submit := perfMeasure(targets, func(i int) {
			if err := s.GenerateImage(ctx, wf, fmt.Sprintf("target_%d", i)); err != nil {
				t.Fatal(err)
			}
		})
		var legacyResponse []byte
		status := perfMeasure(200, func(i int) {
			n, err := s.ImageGeneration(ctx, wf, fmt.Sprintf("target_%d", i%targets))
			if err != nil {
				t.Fatal(err)
			}
			if i == 0 {
				legacyResponse, _ = json.Marshal(n)
			}
		})
		close(g.gate)
		for i := 0; i < targets; i++ {
			for deadline := time.Now().Add(10 * time.Second); ; {
				n, _ := s.ImageGeneration(ctx, wf, fmt.Sprintf("target_%d", i))
				if n.ImageGeneration != nil && n.ImageGeneration.Status != "running" {
					break
				}
				if time.Now().After(deadline) {
					t.Fatal("perf job did not finish")
				}
				time.Sleep(time.Millisecond)
			}
		}
		// 进度/提示写入：交替写同一运行任务的提示（两版均会实际落盘）。
		perfSetJob(t, s, wf, "target_0", "img_perfnotice")
		codes := []string{"submission_unknown", "service_connection"}
		progress := perfMeasure(100, func(i int) { s.updateImageNotice(ctx, wf, "target_0", "img_perfnotice", codes[i%2]) })
		// 写入量单独逐次测量（不计时）：同一文件被重写也按每次实际写入计。
		var progressDisk int64
		for i := 0; i < 10; i++ {
			before := perfDiskSnapshot(root)
			s.updateImageNotice(ctx, wf, "target_0", "img_perfnotice", codes[i%2])
			progressDisk += perfDiskWritten(before, perfDiskSnapshot(root))
		}
		progress.DiskWritten = float64(progressDisk) / 10
		// 结果发布：每次一个新的原任务编号，计时只覆盖发布本身。
		publishDurations := make([]float64, 0, 30)
		var publishDisk int64
		for i := 0; i < 30; i++ {
			job := fmt.Sprintf("img_perfpub%04d", i)
			perfSetJob(t, s, wf, "target_1", job)
			before := perfDiskSnapshot(root)
			r := domain.ImageDelivery{ID: job, OwnerID: 1, WorkflowID: wf, NodeID: "target_1", Title: "perf", Version: ImageVersionDTO{ID: job, Source: "generated", CreatedAt: nowStr(), Prompt: "perf"},
				Attachment: &AttachmentDTO{AssetID: "pub_" + job, Name: "perf.png", Kind: "img", Mime: "image/png", Size: 4}}
			start := time.Now()
			if err := s.publishImageDelivery(ctx, r); err != nil {
				t.Fatal(err)
			}
			publishDurations = append(publishDurations, float64(time.Since(start).Microseconds())/1000)
			publishDisk += perfDiskWritten(before, perfDiskSnapshot(root))
		}
		sort.Float64s(publishDurations)
		publish := perfStats{Count: 30, P50ms: publishDurations[15], P95ms: publishDurations[28], MaxMs: publishDurations[29], DiskWritten: float64(publishDisk) / 30}
		// 锁等待：目标 A 受理时参考图读取较慢（100ms），同画布另一节点的进度写入需等待多久。
		assets.mu.Lock()
		assets.slow = 100 * time.Millisecond
		assets.mu.Unlock()
		g2 := perfGenerator{gate: make(chan struct{})}
		s.imageFactory = func(string, string) (imagegen.Generator, error) { return g2, nil }
		perfSetJob(t, s, wf, "target_2", "img_perfwait")
		started := make(chan struct{})
		done := make(chan struct{})
		go func() {
			close(started)
			_ = s.GenerateImage(ctx, wf, "target_3")
			close(done)
		}()
		<-started
		time.Sleep(20 * time.Millisecond)
		waitStart := time.Now()
		s.updateImageNotice(ctx, wf, "target_2", "img_perfwait", "service_connection")
		lockWait := float64(time.Since(waitStart).Microseconds()) / 1000
		<-done
		close(g2.gate)
		assets.mu.Lock()
		assets.slow = 0
		assets.mu.Unlock()
		perfRecord(t, "shared", size, map[string]any{"canvasBytes": len(canvasBytes), "legacySubmit": submit, "legacyStatus": status, "legacyStatusResponseBytes": len(legacyResponse),
			"progressWrite": progress, "resultPublish": publish, "otherNodeWriteDuringSlowSubmitMs": lockWait})
	}
}
