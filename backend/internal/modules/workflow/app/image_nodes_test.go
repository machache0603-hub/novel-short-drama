package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func TestImageCreationCategorySurvivesSaveAndReload(t *testing.T) {
	svc := newTestService(t)
	ctx := testWorkflowContext()
	detail, err := svc.Create(ctx, "分类整理")
	if err != nil {
		t.Fatal(err)
	}
	n := imageFixture()
	n.ImagePreset = &domain.ImagePresetOriginDTO{ID: "character-preset", Name: "人物三视图"}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "分类整理", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	current := got.Workflow.Nodes[0]
	if !reflect.DeepEqual(current.ImagePreset, n.ImagePreset) || current.Title != n.Title || current.ImageCurrentID != n.ImageCurrentID {
		t.Fatalf("分类来源或原任务发生变化: %+v", current)
	}
	current.X, current.Y = 80, 120
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "分类整理", Nodes: []NodeDTO{current}}); err != nil {
		t.Fatal(err)
	}
	again, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil || !reflect.DeepEqual(again.Workflow.Nodes[0].ImagePreset, n.ImagePreset) {
		t.Fatal("整理后分类未持久保存", err)
	}
	current.ImagePreset = &domain.ImagePresetOriginDTO{ID: "bad", Name: strings.Repeat("字", 51)}
	if err := normalizeImageNodes([]NodeDTO{current}); !errors.Is(err, ErrInvalidImage) {
		t.Fatal("未限制分类快照长度", err)
	}
}

func TestManualImageCategoryPersistsWithoutChangingPresetOrContent(t *testing.T) {
	svc := newTestService(t)
	ctx := testWorkflowContext()
	detail, err := svc.Create(ctx, "手动分类")
	if err != nil {
		t.Fatal(err)
	}
	n := imageFixture()
	n.ImageDisplayOnly = true
	n.ImagePreset = &domain.ImagePresetOriginDTO{ID: "original", Name: "人物三视图"}
	for _, category := range []string{"scene", "prop", "other", "character", ""} {
		n.ImageCategory = category
		if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "手动分类", Nodes: []NodeDTO{n}}); err != nil {
			t.Fatal(err)
		}
		got, err := svc.Get(ctx, detail.Workflow.ID)
		if err != nil {
			t.Fatal(err)
		}
		current := got.Workflow.Nodes[0]
		if current.ImageCategory != category || !reflect.DeepEqual(current.ImagePreset, n.ImagePreset) || current.Title != n.Title || current.ImageCurrentID != n.ImageCurrentID {
			t.Fatalf("分类或原始内容保存错误: %+v", current)
		}
	}
	n.ImageCategory = "unknown"
	if err := normalizeImageNodes([]NodeDTO{n}); !errors.Is(err, ErrInvalidImage) {
		t.Fatal("应拒绝未知分类", err)
	}
	video := []NodeDTO{{ID: "v", Role: "video", ImageCategory: "character"}}
	if err := normalizeImageNodes(video); err != nil || video[0].ImageCategory != "" {
		t.Fatal("非图片不应保存图片分类", err)
	}
}

func TestImageSubjectPersistsWithoutChangingTaskRevision(t *testing.T) {
	svc := newTestService(t)
	ctx := testWorkflowContext()
	detail, err := svc.Create(ctx, "主体形象")
	if err != nil {
		t.Fatal(err)
	}
	n := imageFixture()
	n.ImageDisplayOnly = true
	base := domain.NodeTaskRevision(n)
	n.ImageSubject = &domain.ImageSubjectDTO{Name: " 张三 ", Look: " 冬装 ", Keywords: []string{"冬天", " 棉袄", "冬天"}, Default: true}
	if domain.NodeTaskRevision(n) != base {
		t.Fatal("主体/形象标注不应改变任务内容版本")
	}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "主体形象", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	want := &domain.ImageSubjectDTO{Name: "张三", Look: "冬装", Keywords: []string{"冬天", "棉袄"}, Default: true}
	if current := got.Workflow.Nodes[0]; !reflect.DeepEqual(current.ImageSubject, want) || current.Title != n.Title {
		t.Fatalf("主体/形象保存错误: %+v", current.ImageSubject)
	}
	cleared := []NodeDTO{n}
	cleared[0].ImageSubject = &domain.ImageSubjectDTO{}
	if err := normalizeImageNodes(cleared); err != nil || cleared[0].ImageSubject != nil {
		t.Fatal("空主体应清除标注", err)
	}
	for _, bad := range []domain.ImageSubjectDTO{
		{Look: "冬装"},
		{Name: "张三=李四"},
		{Name: "张三", Look: "冬装；夏装"},
		{Name: "张三", Look: "{{参考图}}"},
		{Name: strings.Repeat("字", 41)},
		{Name: "张三", Keywords: []string{"冬天,雪"}},
		{Name: "张三", Keywords: make([]string, 13)},
	} {
		invalid := []NodeDTO{n}
		value := bad
		invalid[0].ImageSubject = &value
		if err := normalizeImageNodes(invalid); !errors.Is(err, ErrInvalidImage) {
			t.Fatalf("应拒绝无效主体/形象 %+v: %v", bad, err)
		}
	}
	video := []NodeDTO{{ID: "v", Role: "video", ImageSubject: &domain.ImageSubjectDTO{Name: "张三"}}}
	if err := normalizeImageNodes(video); err != nil || video[0].ImageSubject != nil {
		t.Fatal("非图片不应保存主体/形象", err)
	}
}

func imageFixture() NodeDTO {
	a := AttachmentDTO{AssetID: "a", Name: "旧图.png", Kind: "img", Mime: "image/png"}
	b := AttachmentDTO{AssetID: "b", Name: "新图.png", Kind: "img", Mime: "image/png"}
	return NodeDTO{ID: "image", Role: roleImage, Title: "固定名字", IO: true, ImageCurrentID: "v2", Attachments: []AttachmentDTO{a}, ImageHistory: []ImageVersionDTO{{ID: "v1", Attachment: a, Source: "upload"}, {ID: "v2", Attachment: b, Source: "upload"}}}
}
func TestImageSelectionCanonicalPersistence(t *testing.T) {
	svc := newTestService(t)
	ctx := testWorkflowContext()
	detail, _ := svc.Create(ctx, "图片历史")
	n := imageFixture()
	n.Image = &ImageConfigDTO{References: []AttachmentDTO{{AssetID: "reference", Kind: "img"}}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "图片历史", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	current := got.Workflow.Nodes[0]
	if len(current.Attachments) != 1 || current.Attachments[0].AssetID != "b" || len(current.ImageHistory) != 2 || current.Title != "固定名字" || current.Image.References[0].AssetID != "reference" {
		t.Fatalf("选择和历史混淆: %+v", current)
	}
	current.ImageCurrentID = "missing"
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "图片历史", Nodes: []NodeDTO{current}}); !errors.Is(err, ErrInvalidImage) {
		t.Fatalf("无效版本未拒绝: %v", err)
	}
}
func TestImageMigrationOnlyRemovesLegacyMultiImageNodes(t *testing.T) {
	n := imageFixture()
	legacy := NodeDTO{ID: "legacy", Role: roleImage, Attachments: []AttachmentDTO{n.ImageHistory[0].Attachment, n.ImageHistory[1].Attachment}}
	wf := WorkflowDTO{Nodes: []NodeDTO{n, legacy, {ID: "single", Role: roleImage, Attachments: []AttachmentDTO{n.ImageHistory[0].Attachment}}, {ID: "out"}}, Edges: []EdgeDTO{{From: "legacy", To: "out"}, {From: "image", To: "out"}}, Groups: []GroupDTO{{ID: "g", Name: "g", NodeIDs: []string{"legacy", "out"}}}}
	if !migrateImageNodes(&wf) || len(wf.Nodes) != 3 || len(wf.Edges) != 1 || wf.Edges[0].From != "image" {
		t.Fatalf("清理范围错误: %+v", wf)
	}
	if !reflect.DeepEqual(wf.Nodes[0], n) || len(wf.Nodes[1].ImageHistory) != 1 || !reflect.DeepEqual(wf.Groups[0].NodeIDs, []string{"out"}) {
		t.Fatal("历史或其他数据被改动")
	}
	if migrateImageNodes(&wf) {
		t.Fatal("迁移必须幂等")
	}
}

type imageTestAssets struct{ ids []string }

func (a *imageTestAssets) ReadAsset(_ context.Context, id string) (AssetFile, error) {
	a.ids = append(a.ids, id)
	return AssetFile{Name: id + ".png", Mime: "image/png", Data: []byte(id)}, nil
}
func TestDownstreamReadsCurrentImageWithoutPriorRun(t *testing.T) {
	svc := newTestService(t)
	ctx := testWorkflowContext()
	assets := &imageTestAssets{}
	svc.assets = assets
	detail, _ := svc.Create(ctx, "无需先运行图片")
	nodes := []NodeDTO{imageFixture(), {ID: "out", Role: "output", IO: true}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "无需先运行图片", Nodes: nodes, Edges: []EdgeDTO{{From: "image", To: "out"}}}); err != nil {
		t.Fatal(err)
	}
	id, err := svc.StartRun(ctx, detail.Workflow.ID, "out", "single")
	if err != nil {
		t.Fatal(err)
	}
	run := waitRunEnd(t, svc, detail.Workflow.ID, id)
	if run.States["out"].Output != "" {
		t.Fatalf("图片连线不应生成提示词: %+v", run)
	}
	if !reflect.DeepEqual(assets.ids, []string{"b"}) {
		t.Fatalf("历史或参考图被读取: %v", assets.ids)
	}
}
func TestNamedAndLegacyVideoReferencesFollowCurrentImage(t *testing.T) {
	svc := newTestService(t)
	assets := &imageTestAssets{}
	svc.assets = assets
	nodes := []NodeDTO{imageFixture()}
	if err := normalizeImageNodes(nodes); err != nil {
		t.Fatal(err)
	}
	byID := map[string]NodeDTO{"image": nodes[0]}
	text := "{{图片:image:旧图.png}}"
	images, _ := svc.resolveNodeImageRefs(testWorkflowContext(), "task", []*string{&text}, byID, 0)
	if len(images) != 1 || string(images[0].Data) != "b" || !strings.Contains(text, "新图.png") {
		t.Fatal("文件名引用未跟随当前图")
	}
	req := contract.RequestDTO{Input: "{{图片:image:旧图.png}} {{参考图:a}}"}
	if err := svc.prepareVideoReferences(testWorkflowContext(), NodeDTO{}, []string{"image"}, byID, &req); err != nil {
		t.Fatal(err)
	}
	if len(req.Images) != 1 || req.Images[0].AssetID != "b" || strings.Contains(req.Input, "{{") {
		t.Fatalf("视频旧引用未跟随: %+v", req)
	}
}
func TestImageGenerationUnavailableAndOwnerChecked(t *testing.T) {
	svc := newTestService(t)
	ctx := testWorkflowContext()
	detail, _ := svc.Create(ctx, "接口预留")
	_ = svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "接口预留", Nodes: []NodeDTO{{ID: "img", Role: roleImage}}})
	models, err := svc.ImageModels(ctx)
	if err != nil || len(models.List) != 0 {
		t.Fatal("不应出现模拟模型")
	}
	if err := svc.GenerateImage(ctx, detail.Workflow.ID, "img"); !errors.Is(err, ErrImageModelUnavailable) {
		t.Fatal(err)
	}
	if err := svc.GenerateImage(context.Background(), detail.Workflow.ID, "img"); !errors.Is(err, ErrUnauthorized) {
		t.Fatal("缺少鉴权")
	}
	if _, err := svc.StartRun(ctx, detail.Workflow.ID, "img", "single"); !errors.Is(err, ErrImageModelUnavailable) {
		t.Fatal("空图不应伪装执行成功")
	}
}

func TestDisplayOnlyImagePersistsAsReference(t *testing.T) {
	svc := newTestService(t)
	ctx := testWorkflowContext()
	detail, err := svc.Create(ctx, "纯图像")
	if err != nil {
		t.Fatal(err)
	}
	n := NodeDTO{ID: "reference", Role: roleImage, Title: "参考.png", ImageDisplayOnly: true, Attachments: []AttachmentDTO{{AssetID: "picture", Name: "参考.png", Kind: "img", Mime: "image/png"}}}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "纯图像", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil {
		t.Fatal(err)
	}
	current := got.Workflow.Nodes[0]
	if !current.ImageDisplayOnly || len(current.Attachments) != 1 || current.Attachments[0].AssetID != "picture" {
		t.Fatalf("纯图像标记或附件丢失: %+v", current)
	}
}

func TestDisplayOnlyMediaPersistsAndRejectsInvalidBlocks(t *testing.T) {
	for _, kind := range []string{"video", "audio"} {
		t.Run(kind, func(t *testing.T) {
			svc := newTestService(t)
			ctx := testWorkflowContext()
			detail, err := svc.Create(ctx, "素材")
			if err != nil {
				t.Fatal(err)
			}
			node := NodeDTO{ID: "media", Role: "input", MediaDisplayOnly: true, Model: "stale-model", Input: "stale input", Attachments: []AttachmentDTO{{AssetID: "asset", Name: "素材", Kind: kind}}}
			if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "素材", Nodes: []NodeDTO{node}}); err != nil {
				t.Fatal(err)
			}
			got, err := svc.Get(ctx, detail.Workflow.ID)
			if err != nil {
				t.Fatal(err)
			}
			n := got.Workflow.Nodes[0]
			if !n.MediaDisplayOnly || !n.IO || n.Model != "" || n.Input != "" || n.Attachments[0].Kind != kind {
				t.Fatalf("素材未正确恢复: %+v", n)
			}
			node.Attachments = nil
			if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "素材", Nodes: []NodeDTO{node}}); err == nil {
				t.Fatal("空素材应被拒绝")
			}
		})
	}
}

func TestUnsupportedLinkedMediaRejectedBeforeAssetRead(t *testing.T) {
	svc := newTestService(t)
	for _, kind := range []string{"audio", "video"} {
		req := contract.RequestDTO{}
		err := svc.prepareVideoReferences(testWorkflowContext(), NodeDTO{}, []string{"media"}, map[string]NodeDTO{"media": {MediaDisplayOnly: true, Attachments: []AttachmentDTO{{AssetID: "asset", Kind: kind}}}}, &req)
		if err == nil || !strings.Contains(err.Error(), "不支持连线") {
			t.Fatalf("未拒绝不支持的素材 %s: %v", kind, err)
		}
	}
}
