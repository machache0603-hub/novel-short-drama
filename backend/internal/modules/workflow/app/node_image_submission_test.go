package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	imagegen "backend/internal/modules/workflow/internal/task/image"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
)

// recordingImageGenerator 记录每次真实生图请求的参考字节，用于核对“采用版本”和“同名不同图”。
type recordingImageGenerator struct {
	mu       sync.Mutex
	requests []imagegen.RequestDTO
	gate     chan struct{}
	calls    atomic.Int32
}

func (g *recordingImageGenerator) Generate(ctx context.Context, r imagegen.RequestDTO) (imagegen.MediaDTO, error) {
	g.calls.Add(1)
	g.mu.Lock()
	copy := r
	copy.References = append([]imagegen.ReferenceDTO(nil), r.References...)
	g.requests = append(g.requests, copy)
	g.mu.Unlock()
	if g.gate != nil {
		select {
		case <-g.gate:
		case <-ctx.Done():
			return imagegen.MediaDTO{}, ctx.Err()
		}
	}
	return imagegen.MediaDTO{Name: "成品.png", Mime: "image/png", Data: []byte("result")}, nil
}

func (g *recordingImageGenerator) referenceData() [][]string {
	g.mu.Lock()
	defer g.mu.Unlock()
	out := [][]string{}
	for _, r := range g.requests {
		refs := []string{}
		for _, ref := range r.References {
			refs = append(refs, testPNGOwner(ref.Data))
		}
		out = append(out, refs)
	}
	return out
}

var testPNGOwners sync.Map

// testPNG 为每个素材 ID 生成内容不同的 1×1 有效 PNG，供请求体积探测和身份核对。
func testPNG(id string) []byte {
	sum := sha256.Sum256([]byte(id))
	img := image.NewRGBA(image.Rect(0, 0, 1, 1))
	img.Set(0, 0, color.RGBA{sum[0], sum[1], sum[2], 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		panic(err)
	}
	testPNGOwners.Store(buf.String(), id)
	return buf.Bytes()
}

func testPNGOwner(data []byte) string {
	if id, ok := testPNGOwners.Load(string(data)); ok {
		return id.(string)
	}
	return "unknown"
}

// gatedAssets 可以让指定素材的读取在锁外准备阶段停住，模拟慢速读图。
type gatedAssets struct {
	mu      sync.Mutex
	block   map[string]chan struct{}
	entered chan string
	data    map[string]func() []byte
	reads   atomic.Int32
}

func (a *gatedAssets) ReadAsset(ctx context.Context, id string) (AssetFile, error) {
	a.reads.Add(1)
	a.mu.Lock()
	wait := a.block[id]
	supply := a.data[id]
	a.mu.Unlock()
	if wait != nil {
		if a.entered != nil {
			a.entered <- id
		}
		select {
		case <-wait:
		case <-ctx.Done():
			return AssetFile{}, ctx.Err()
		}
	}
	data := testPNG(id)
	if supply != nil {
		data = supply()
	}
	return AssetFile{Name: id + ".png", Mime: "image/png", Data: data}, nil
}

func imageSubmissionService(t *testing.T) (*service, *recordingImageGenerator, *gatedAssets) {
	t.Helper()
	s := newTestService(t)
	s.routes = &routeRegistry{Groups: []modelRoute{{Name: "image", Kind: "image", Model: "gpt-image-2", Enabled: true, Members: []routeMember{{Provider: "p"}}}}}
	s.imageModels = &imageModelRegistry{managed: []managedImageProvider{{ID: "p", Base: "https://images.example.com", Key: "test", Enabled: true, Models: []string{"gpt-image-2"}}}}
	assets := &gatedAssets{block: map[string]chan struct{}{}, data: map[string]func() []byte{}}
	s.assets, s.assetSink = assets, &versionAssetSink{}
	g := &recordingImageGenerator{}
	s.imageFactory = func(string, string) (imagegen.Generator, error) { return g, nil }
	// 后台任务在临时目录清理前结束，避免迟到写入。
	t.Cleanup(func() { s.imageDeliveryCancel(); s.imageDeliveryWG.Wait() })
	return s, g, assets
}

func imageTarget(id, prompt string) NodeDTO {
	n := NodeDTO{ID: id, Title: id, Role: roleImage, IO: true, Model: "managed-image:p:gpt-image-2"}
	n.Image = &ImageConfigDTO{Prompt: &prompt}
	return n
}

func imageSource(id string, current string, versions ...string) NodeDTO {
	n := NodeDTO{ID: id, Title: id, Role: roleImage, IO: true, ImageCurrentID: current}
	for _, version := range versions {
		a := AttachmentDTO{AssetID: "asset-" + version, Name: "同名.png", Kind: "img", Mime: "image/png"}
		n.ImageHistory = append(n.ImageHistory, ImageVersionDTO{ID: version, Attachment: a, Source: "upload"})
		if version == current {
			n.Attachments = []AttachmentDTO{a}
		}
	}
	return n
}

// seedWorkflow 直接写入仓库，可放入整图保存会拒绝的坏节点，模拟历史遗留数据。
func seedWorkflow(t *testing.T, s *service, nodes []NodeDTO, edges []EdgeDTO) string {
	t.Helper()
	ctx := testWorkflowContext()
	detail, err := s.Create(ctx, "images")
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

func nodeRevision(t *testing.T, s *service, wf, id string) string {
	t.Helper()
	draft, err := s.repo.(nodeImageRepository).LoadNodeDraft(testWorkflowContext(), wf, id)
	if err != nil {
		t.Fatal(err)
	}
	return draft.Node.TaskRevision
}

func imageRequest(t *testing.T, s *service, wf, submission string, node NodeDTO) domain.NodeImageSubmissionRequest {
	t.Helper()
	return domain.NodeImageSubmissionRequest{SubmissionID: submission, Node: node, BaseRevision: nodeRevision(t, s, wf, node.ID)}
}

func waitImageState(t *testing.T, s *service, wf, node, status string) NodeDTO {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		n, err := s.loadImageNode(testWorkflowContext(), wf, node)
		if err == nil && n.ImageGeneration != nil && n.ImageGeneration.Status == status {
			return n
		}
		if time.Now().After(deadline) {
			t.Fatalf("image %s did not reach %s: %+v %v", node, status, n.ImageGeneration, err)
		}
		time.Sleep(time.Millisecond)
	}
}

func draftFileCount(t *testing.T, s *service, wf string) int {
	t.Helper()
	repo := s.repo.(*fsRepository)
	entries, err := os.ReadDir(filepath.Join(repo.Root(), ".node-drafts", wf))
	if errors.Is(err, os.ErrNotExist) {
		return 0
	}
	if err != nil {
		t.Fatal(err)
	}
	return len(entries)
}

func TestNodeImageSubmissionIgnoresUnrelatedBrokenNodes(t *testing.T) {
	s, g, _ := imageSubmissionService(t)
	ctx := testWorkflowContext()
	// 无关块：图片选择已失效、空模型文字任务、互相成环；旧整图入口会因它们拒绝。
	broken := NodeDTO{ID: "broken", Role: roleImage, IO: true, ImageCurrentID: "missing", ImageHistory: []ImageVersionDTO{{ID: "v1", Source: "upload", Attachment: AttachmentDTO{AssetID: "x", Kind: "img"}}}}
	wf := seedWorkflow(t, s, []NodeDTO{imageTarget("target", "画山门"), broken, {ID: "a", Role: "work"}, {ID: "b", Role: "work"}}, []EdgeDTO{{From: "a", To: "b"}, {From: "b", To: "a"}})
	if err := s.GenerateImage(ctx, wf, "target"); err == nil {
		t.Fatal("legacy whole-canvas path no longer rejects broken unrelated nodes; fixture is not meaningful")
	}
	dto, err := s.SubmitNodeImage(ctx, wf, "target", imageRequest(t, s, wf, "submission-unrelated-0001", imageTarget("target", "画山门")))
	if err != nil || dto.Status != "accepted" || !strings.HasPrefix(dto.GenerationID, "img_") {
		t.Fatalf("unrelated broken nodes blocked independent image: %+v %v", dto, err)
	}
	waitImageState(t, s, wf, "target", "succeeded")
	if g.calls.Load() != 1 {
		t.Fatalf("expected one generation, got %d", g.calls.Load())
	}
}

func TestNodeImageSubmissionRejectsInvalidRelatedInput(t *testing.T) {
	s, g, _ := imageSubmissionService(t)
	ctx := testWorkflowContext()
	broken := imageSource("source", "missing", "v1")
	wf := seedWorkflow(t, s, []NodeDTO{imageTarget("target", "参考来源"), broken}, []EdgeDTO{{From: "source", To: "target"}})
	dto, err := s.SubmitNodeImage(ctx, wf, "target", imageRequest(t, s, wf, "submission-related-00001", imageTarget("target", "参考来源")))
	if err != nil || dto.Status != "failed" || dto.Message == "" {
		t.Fatalf("invalid connected reference must reject this submission: %+v %v", dto, err)
	}
	if g.calls.Load() != 0 {
		t.Fatal("rejected submission reached upstream")
	}
	node, _ := s.loadImageNode(ctx, wf, "target")
	if node.ImageGeneration != nil {
		t.Fatal("rejected submission created an image job")
	}
}

func TestNodeImageSubmissionUsesSelectedVersionAndAssetIdentity(t *testing.T) {
	s, g, _ := imageSubmissionService(t)
	ctx := testWorkflowContext()
	// 选中 B 但附件投影仍是旧 A；两个来源文件名相同但资产不同。
	first := imageSource("first", "b", "a", "b")
	first.Attachments = []AttachmentDTO{first.ImageHistory[0].Attachment}
	second := imageSource("second", "c", "c")
	target := imageTarget("target", "{{图片:first:同名.png}} 与 {{图片:second:同名.png}}")
	wf := seedWorkflow(t, s, []NodeDTO{target, first, second}, []EdgeDTO{{From: "first", To: "target"}, {From: "second", To: "target"}})
	dto, err := s.SubmitNodeImage(ctx, wf, "target", imageRequest(t, s, wf, "submission-selected-00001", target))
	if err != nil || dto.Status != "accepted" {
		t.Fatalf("submission failed: %+v %v", dto, err)
	}
	waitImageState(t, s, wf, "target", "succeeded")
	refs := g.referenceData()
	if len(refs) != 1 || fmt.Sprint(refs[0]) != "[asset-b asset-c]" {
		t.Fatalf("selected history or same-name identity was not respected: %v", refs)
	}
	if prompt := g.requests[0].Prompt; prompt != "第1张参考图 与 第2张参考图" {
		t.Fatalf("prompt references not resolved by node identity: %q", prompt)
	}
}

func TestNodeImageSubmissionIdempotencyAndIsolation(t *testing.T) {
	s, g, _ := imageSubmissionService(t)
	g.gate = make(chan struct{})
	ctx := testWorkflowContext()
	wf := seedWorkflow(t, s, []NodeDTO{imageTarget("one", "第一张"), imageTarget("two", "第二张")}, nil)
	request := imageRequest(t, s, wf, "submission-idempotent-001", imageTarget("one", "第一张"))
	// 视频命名空间里已有同编号记录，图片受理不能命中它。
	if err := s.repo.(nodeSubmissionRepository).StoreNodeSubmission(ctx, wf, domain.NodeSubmissionRecord{SubmissionID: request.SubmissionID, NodeID: "one", PayloadHash: "video", Phase: "failed", CreatedAt: nowStr(), UpdatedAt: nowStr()}); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	results := make(chan domain.NodeImageSubmissionDTO, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			dto, err := s.SubmitNodeImage(ctx, wf, "one", request)
			if err != nil {
				t.Error(err)
				return
			}
			results <- dto
		}()
	}
	wg.Wait()
	close(results)
	generation := ""
	for dto := range results {
		if dto.Status != "accepted" && dto.Status != "pending" {
			t.Fatalf("replay returned %+v", dto)
		}
		if dto.GenerationID != "" {
			if generation != "" && generation != dto.GenerationID {
				t.Fatal("same submission created two image jobs")
			}
			generation = dto.GenerationID
		}
	}
	replay, err := s.SubmitNodeImage(ctx, wf, "one", request)
	if err != nil || replay.Status != "accepted" || replay.GenerationID == "" || generation != "" && replay.GenerationID != generation {
		t.Fatalf("replay did not return the original job: %+v %v", replay, err)
	}
	lost, err := s.NodeImageSubmission(ctx, wf, "one", request.SubmissionID)
	if err != nil || lost.GenerationID != replay.GenerationID {
		t.Fatalf("lost response could not be reconciled: %+v %v", lost, err)
	}
	changed := request
	changed.Node = imageTarget("one", "改过的内容")
	if _, err := s.SubmitNodeImage(ctx, wf, "one", changed); !errors.Is(err, domain.ErrNodeSubmissionReuse) {
		t.Fatalf("reused submission id with different content: %v", err)
	}
	other := imageRequest(t, s, wf, request.SubmissionID, imageTarget("two", "第二张"))
	if _, err := s.SubmitNodeImage(ctx, wf, "two", other); !errors.Is(err, domain.ErrNodeSubmissionReuse) {
		t.Fatalf("submission id crossed nodes: %v", err)
	}
	if _, err := s.NodeImageSubmission(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"}), wf, "one", request.SubmissionID); err == nil {
		t.Fatal("submission readable by another user")
	}
	// 不同节点可同时受理；同节点的新旧入口互斥。
	second, err := s.SubmitNodeImage(ctx, wf, "two", imageRequest(t, s, wf, "submission-idempotent-002", imageTarget("two", "第二张")))
	if err != nil || second.Status != "accepted" {
		t.Fatalf("second node blocked: %+v %v", second, err)
	}
	if err := s.GenerateImage(ctx, wf, "one"); !errors.Is(err, ErrAlreadyRun) {
		t.Fatalf("legacy endpoint duplicated running node: %v", err)
	}
	close(g.gate)
	waitImageState(t, s, wf, "one", "succeeded")
	waitImageState(t, s, wf, "two", "succeeded")
	if g.calls.Load() != 2 {
		t.Fatalf("expected exactly two upstream requests, got %d", g.calls.Load())
	}
	video, err := s.repo.(nodeSubmissionRepository).LoadNodeSubmission(ctx, wf, request.SubmissionID)
	if err != nil || video.PayloadHash != "video" || video.Kind != "" {
		t.Fatalf("video record was reinterpreted: %+v %v", video, err)
	}
}

func TestNodeImageLegacyRunningBlocksIndependentSubmission(t *testing.T) {
	s, g, _ := imageSubmissionService(t)
	g.gate = make(chan struct{})
	ctx := testWorkflowContext()
	wf := seedWorkflow(t, s, []NodeDTO{imageTarget("target", "旧入口")}, nil)
	if err := s.GenerateImage(ctx, wf, "target"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SubmitNodeImage(ctx, wf, "target", imageRequest(t, s, wf, "submission-legacy-0001", imageTarget("target", "旧入口"))); !errors.Is(err, ErrAlreadyRun) {
		t.Fatalf("new endpoint duplicated legacy job: %v", err)
	}
	close(g.gate)
	waitImageState(t, s, wf, "target", "succeeded")
}

// failingReceiptRepo 模拟“任务已持久化，但首次受理回执写入失败”。
type failingReceiptRepo struct {
	*fsRepository
	fail atomic.Bool
}

func (r *failingReceiptRepo) StoreNodeImageSubmission(ctx context.Context, wf string, record domain.NodeSubmissionRecord) error {
	if record.Phase == "accepted" && r.fail.Load() {
		return errors.New("receipt write failed")
	}
	return r.fsRepository.StoreNodeImageSubmission(ctx, wf, record)
}

func TestNodeImageReceiptWriteFailureStaysAccepted(t *testing.T) {
	s, g, _ := imageSubmissionService(t)
	g.gate = make(chan struct{})
	repo := &failingReceiptRepo{fsRepository: s.repo.(*fsRepository)}
	repo.fail.Store(true)
	s.repo = repo
	ctx := testWorkflowContext()
	wf := seedWorkflow(t, s, []NodeDTO{imageTarget("target", "回执")}, nil)
	dto, err := s.SubmitNodeImage(ctx, wf, "target", imageRequest(t, s, wf, "submission-receipt-0001", imageTarget("target", "回执")))
	if err != nil || dto.Status != "accepted" {
		t.Fatalf("receipt failure changed acceptance: %+v %v", dto, err)
	}
	read, err := s.NodeImageSubmission(ctx, wf, "target", "submission-receipt-0001")
	if err != nil || read.Status != "accepted" || read.GenerationID != dto.GenerationID {
		t.Fatalf("persisted job not recognised after receipt failure: %+v %v", read, err)
	}
	close(g.gate)
	waitImageState(t, s, wf, "target", "succeeded")
	if g.calls.Load() != 1 {
		t.Fatal("receipt failure caused another generation")
	}
}

func TestNodeImageProjectionCrashWindows(t *testing.T) {
	s, _, _ := imageSubmissionService(t)
	ctx := testWorkflowContext()
	wf := seedWorkflow(t, s, []NodeDTO{imageTarget("target", "窗口")}, nil)
	repo := s.repo.(nodeImageRepository)
	store := func(id, run string, dispatch bool) {
		t.Helper()
		if err := repo.StoreNodeImageSubmission(ctx, wf, domain.NodeSubmissionRecord{Kind: domain.NodeSubmissionKindImage, SubmissionID: id, NodeID: "target", PayloadHash: "h", RunID: run, Phase: "pending", DispatchIntent: dispatch, CreatedAt: nowStr(), UpdatedAt: nowStr()}); err != nil {
			t.Fatal(err)
		}
	}
	store("crash-before-intent-001", "img_e00001", false)
	store("crash-after-intent-0002", "img_e00002", true)
	for _, id := range []string{"crash-before-intent-001", "crash-after-intent-0002"} {
		dto, err := s.NodeImageSubmission(ctx, wf, "target", id)
		if err != nil || dto.Status != "failed" || dto.GenerationID != "" {
			t.Fatalf("%s: never-dispatched record must be failed, not accepted: %+v %v", id, dto, err)
		}
	}
	// 原任务已落盘但回执缺失：只依据原 img_ 证据判为已受理。
	store("crash-after-node-00003", "img_e00003", true)
	if _, err := s.updateImageNode(ctx, wf, "target", func(n *NodeDTO) (bool, error) {
		n.ImageGeneration = &ImageGenerationDTO{ID: "img_e00003", Status: "running", Phase: "queued"}
		return true, nil
	}); err != nil {
		t.Fatal(err)
	}
	dto, err := s.NodeImageSubmission(ctx, wf, "target", "crash-after-node-00003")
	if err != nil || dto.Status != "accepted" || dto.GenerationID != "img_e00003" {
		t.Fatalf("persisted job not recognised: %+v %v", dto, err)
	}
	// 读取不补写记录。
	record, _ := repo.LoadNodeImageSubmission(ctx, wf, "crash-after-node-00003")
	if record.Phase != "pending" {
		t.Fatal("status read wrote the submission record")
	}
}

func TestNodeImageInputChangeOrDeleteDuringPrepare(t *testing.T) {
	s, g, assets := imageSubmissionService(t)
	ctx := testWorkflowContext()
	assets.entered = make(chan string, 4)
	target := imageTarget("target", "慢速参考")
	target.Image.References = []AttachmentDTO{{AssetID: "slow", Name: "slow.png", Kind: "img"}}
	wf := seedWorkflow(t, s, []NodeDTO{target}, nil)
	run := func(id string, during func()) domain.NodeImageSubmissionDTO {
		t.Helper()
		gate := make(chan struct{})
		assets.mu.Lock()
		assets.block["slow"] = gate
		assets.mu.Unlock()
		done := make(chan domain.NodeImageSubmissionDTO, 1)
		request := imageRequest(t, s, wf, id, target)
		go func() {
			dto, err := s.SubmitNodeImage(ctx, wf, "target", request)
			if err != nil {
				t.Error(err)
			}
			done <- dto
		}()
		<-assets.entered
		during()
		close(gate)
		return <-done
	}
	edited := run("prepare-change-000001", func() {
		next := target
		prompt := "用户在准备期间修改"
		next.Image = &ImageConfigDTO{Prompt: &prompt, References: target.Image.References}
		if err := s.Save(ctx, wf, SaveReq{Name: "images", Nodes: []NodeDTO{next}, NodeVersions: map[string]string{"target": nodeRevision(t, s, wf, "target")}}); err != nil {
			t.Fatal(err)
		}
	})
	if edited.Status != "failed" {
		t.Fatalf("changed input during prepare was dispatched: %+v", edited)
	}
	// 保存后的最新草稿成为新的基础；删除后撤销恢复同 ID 也不能让旧准备继续派发。
	latest, _ := s.loadImageNode(ctx, wf, "target")
	target = latest
	deleted := run("prepare-delete-000001", func() {
		if err := s.Save(ctx, wf, SaveReq{Name: "images", Nodes: []NodeDTO{}, DeletedNodeIDs: []string{"target"}, NodeVersions: map[string]string{"target": nodeRevision(t, s, wf, "target")}}); err != nil {
			t.Fatal(err)
		}
		if err := s.Save(ctx, wf, SaveReq{Name: "images", Nodes: []NodeDTO{latest}}); err != nil {
			t.Fatal(err)
		}
	})
	if deleted.Status != "failed" {
		t.Fatalf("deleted and restored node continued an old preparation: %+v", deleted)
	}
	if g.calls.Load() != 0 {
		t.Fatal("invalidated preparation reached upstream")
	}
	node, _ := s.loadImageNode(ctx, wf, "target")
	if node.ImageGeneration != nil {
		t.Fatalf("invalidated preparation created job %+v", node.ImageGeneration)
	}
}

func TestNodeImageVideoShareNodeAdmission(t *testing.T) {
	s, _, assets := imageSubmissionService(t)
	ctx := testWorkflowContext()
	assets.entered = make(chan string, 1)
	gate := make(chan struct{})
	assets.block["slow"] = gate
	target := imageTarget("target", "共享受理键")
	target.Image.References = []AttachmentDTO{{AssetID: "slow", Kind: "img"}}
	wf := seedWorkflow(t, s, []NodeDTO{target}, nil)
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, _ = s.SubmitNodeImage(ctx, wf, "target", imageRequest(t, s, wf, "shared-image-admission1", target))
	}()
	<-assets.entered
	video := NodeDTO{ID: "target", Role: roleVideo, Model: "mock"}
	if _, err := s.SubmitNodeVideo(ctx, wf, "target", domain.NodeVideoSubmissionRequest{SubmissionID: "shared-video-admission1", Node: video}); !errors.Is(err, domain.ErrNodeSubmissionBusy) {
		t.Fatalf("video admission overlapped image admission on the same node: %v", err)
	}
	close(gate)
	<-done
	waitImageState(t, s, wf, "target", "succeeded")
}

func TestNodeImageStatusReadOnlyAndOrphanEvidence(t *testing.T) {
	s, g, _ := imageSubmissionService(t)
	ctx := testWorkflowContext()
	var err error
	if s.imageSubmissions, err = repository.NewImageSubmissionStore(ctx, t.TempDir(), nil); err != nil {
		t.Fatal(err)
	}
	if s.imageDeliveries, err = repository.NewImageDeliveryStore(ctx, t.TempDir(), nil); err != nil {
		t.Fatal(err)
	}
	wf := seedWorkflow(t, s, []NodeDTO{imageTarget("target", "中断")}, nil)
	if _, err := s.updateImageNode(ctx, wf, "target", func(n *NodeDTO) (bool, error) {
		n.ImageGeneration = &ImageGenerationDTO{ID: "img_orphan0001", Status: "running", Phase: "generating", Progress: 30}
		return true, nil
	}); err != nil {
		t.Fatal(err)
	}
	before := draftFileCount(t, s, wf)
	states, err := s.NodeImageStates(ctx, wf, []string{"target", "missing"})
	if err != nil || len(states) != 2 || states[0].ImageGeneration.Status != "running" || !states[1].Missing {
		t.Fatalf("before startup recovery the job must stay running: %+v %v", states, err)
	}
	s.imageRecoveryReady.Store(true)
	states, err = s.NodeImageStates(ctx, wf, []string{"target"})
	if err != nil || states[0].ImageGeneration.Status != "failed" || states[0].ImageGeneration.Error != imageInterruptedMessage {
		t.Fatalf("orphan evidence not projected: %+v %v", states, err)
	}
	legacy, err := s.ImageGeneration(ctx, wf, "target")
	if err != nil || legacy.ImageGeneration.Status != "failed" {
		t.Fatalf("legacy read projection differs: %+v %v", legacy.ImageGeneration, err)
	}
	stored, _ := s.loadImageNode(ctx, wf, "target")
	if stored.ImageGeneration.Status != "running" || draftFileCount(t, s, wf) != before {
		t.Fatal("status GET wrote business state")
	}
	// 持久检查点存在时不能判为中断。
	if err := s.imageSubmissions.Save(ctx, domain.ImageSubmission{Delivery: domain.ImageDelivery{ID: "img_orphan0001", OwnerID: 1, WorkflowID: wf, NodeID: "target"}, Submission: contract.ImageTaskSubmission{Base: "https://images.example.com", Credential: "test", IdempotencyKey: "k", Body: []byte(`{}`)}}); err != nil {
		t.Fatal(err)
	}
	states, _ = s.NodeImageStates(ctx, wf, []string{"target"})
	if states[0].ImageGeneration.Status != "running" {
		t.Fatal("recoverable upstream checkpoint was projected as failed")
	}
	if err := s.imageSubmissions.Delete(ctx, "img_orphan0001"); err != nil {
		t.Fatal(err)
	}
	// 显式重新提交时才落盘清理遗留任务并受理新任务。
	dto, err := s.SubmitNodeImage(ctx, wf, "target", imageRequest(t, s, wf, "after-orphan-000000001", imageTarget("target", "中断")))
	if err != nil || dto.Status != "accepted" || dto.GenerationID == "img_orphan0001" {
		t.Fatalf("orphan blocked explicit resubmission: %+v %v", dto, err)
	}
	waitImageState(t, s, wf, "target", "succeeded")
	if g.calls.Load() != 1 {
		t.Fatal("orphan cleanup resubmitted the old job")
	}
	if _, err := s.NodeImageStates(ctx, wf, make([]string, 257)); err == nil {
		t.Fatal("oversized status range accepted")
	}
	empty, err := s.NodeImageStates(ctx, wf, nil)
	if err != nil || len(empty) != 0 {
		t.Fatal("empty status range must not read")
	}
}

func TestNodeImageLateResultKeepsNewDraftAndSelection(t *testing.T) {
	s, g, _ := imageSubmissionService(t)
	g.gate = make(chan struct{})
	ctx := testWorkflowContext()
	target := imageSource("target", "v1", "v1", "v2")
	prompt := "原提示词"
	target.Model, target.Image = "managed-image:p:gpt-image-2", &ImageConfigDTO{Prompt: &prompt}
	wf := seedWorkflow(t, s, []NodeDTO{target}, nil)
	dto, err := s.SubmitNodeImage(ctx, wf, "target", imageRequest(t, s, wf, "late-result-0000000001", target))
	if err != nil || dto.Status != "accepted" {
		t.Fatalf("submission failed: %+v %v", dto, err)
	}
	// 生成期间用户改提示词并改选旧版本；进度写入与整图保存交错。
	s.updateImagePhase(ctx, wf, "target", dto.GenerationID, "generating")
	edited, _ := s.loadImageNode(ctx, wf, "target")
	nextPrompt := "生成期间的新草稿"
	edited.Image = &ImageConfigDTO{Prompt: &nextPrompt}
	edited.ImageCurrentID, edited.Attachments = "v2", []AttachmentDTO{edited.ImageHistory[1].Attachment}
	edited.ImageGeneration = nil
	if err := s.Save(ctx, wf, SaveReq{Name: "images", Nodes: []NodeDTO{edited}, NodeVersions: map[string]string{"target": dto.NodeRevision}}); err != nil {
		t.Fatal(err)
	}
	close(g.gate)
	done := waitImageState(t, s, wf, "target", "succeeded")
	if *done.Image.Prompt != nextPrompt || done.ImageCurrentID != "v2" {
		t.Fatalf("late result overwrote new draft or selection: prompt=%q current=%s", *done.Image.Prompt, done.ImageCurrentID)
	}
	if done.ImageHistory[len(done.ImageHistory)-1].ID != dto.GenerationID {
		t.Fatal("result not appended to original node history")
	}
	result, err := s.NodeImageResult(ctx, wf, "target", dto.GenerationID)
	if err != nil || result.Version == nil || result.Version.ID != dto.GenerationID || result.ImageCurrentID != "v2" || result.TaskRevision == "" {
		t.Fatalf("incremental result read: %+v %v", result, err)
	}
}

func TestNodeImageReferenceBytesFixedAfterQueue(t *testing.T) {
	s, g, assets := imageSubmissionService(t)
	ctx := testWorkflowContext()
	var reads atomic.Int32
	assets.data["changing"] = func() []byte {
		if reads.Add(1) == 1 {
			return testPNG("original")
		}
		return testPNG("replaced")
	}
	target := imageTarget("target", "固定参考")
	target.Image.References = []AttachmentDTO{{AssetID: "changing", Kind: "img"}}
	wf := seedWorkflow(t, s, []NodeDTO{target}, nil)
	dto, err := s.SubmitNodeImage(ctx, wf, "target", imageRequest(t, s, wf, "fixed-reference-0000001", target))
	if err != nil || dto.Status != "accepted" {
		t.Fatalf("submission failed: %+v %v", dto, err)
	}
	failed := waitImageState(t, s, wf, "target", "failed")
	if !strings.Contains(failed.ImageGeneration.Error, "参考图内容已变化") || g.calls.Load() != 0 {
		t.Fatalf("changed reference bytes were sent: %+v calls=%d", failed.ImageGeneration, g.calls.Load())
	}
}
