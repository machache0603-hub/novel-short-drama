package app

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"backend/internal/modules/workflow/internal/task/contract"
	"backend/internal/pkg/ctxutil"
)

type referenceAssetReader struct {
	ids   []string
	deny  string
	owner int64
}

func (r *referenceAssetReader) ReadAsset(ctx context.Context, id string) (AssetFile, error) {
	user, _ := ctxutil.CurrentUser(ctx)
	if user.ID != r.owner {
		return AssetFile{}, fmt.Errorf("用户上下文未透传")
	}
	r.ids = append(r.ids, id)
	if id == r.deny {
		return AssetFile{}, fmt.Errorf("资产不可访问")
	}
	return AssetFile{Name: "重命名.png", Mime: "image/png", Data: []byte("\x89PNG\r\n\x1a\n")}, nil
}

func TestVideoReferenceReadAllNineAndDeduplicateUpstream(t *testing.T) {
	ctx := testWorkflowContext()
	user, _ := ctxutil.CurrentUser(ctx)
	svc := newTestService(t)
	reader := &referenceAssetReader{owner: user.ID}
	svc.assets = reader
	node := NodeDTO{ID: "video", Role: roleVideo, Video: &VideoParamsDTO{Mode: "omni"}}
	for i := range 9 {
		node.Attachments = append(node.Attachments, AttachmentDTO{AssetID: fmt.Sprint(i), Name: fmt.Sprintf("图%d.png", i), Kind: "img"})
	}
	up := NodeDTO{ID: "up", Attachments: node.Attachments[:2]}
	req := taskRequest(node, "r")
	req.Input = "让{{参考图:0}}走入{{参考图:8}}，参考{{图片:up:图1.png}}"
	if err := svc.prepareVideoReferences(ctx, node, []string{"up", "up"}, map[string]NodeDTO{"up": up}, &req); err != nil {
		t.Fatal(err)
	}
	if len(req.Images) != 9 || len(reader.ids) != 9 {
		t.Fatal("仍沿用四张图限制或未去重")
	}
	if req.Input != "让【图片1】走入【图片9】，参考【图片2】" {
		t.Fatalf("引用编号不正确: %s", req.Input)
	}
	for i, image := range req.Images {
		if image.AssetID != fmt.Sprint(i) {
			t.Fatal("图片身份或顺序丢失")
		}
	}
}

func TestVideoReferencesRejectMissingAndOnlyReadFrameSelection(t *testing.T) {
	ctx := testWorkflowContext()
	user, _ := ctxutil.CurrentUser(ctx)
	svc := newTestService(t)
	reader := &referenceAssetReader{owner: user.ID, deny: "private"}
	svc.assets = reader
	node := NodeDTO{ID: "v", Role: roleVideo, Video: &VideoParamsDTO{Mode: "omni"}, Attachments: []AttachmentDTO{{AssetID: "private", Kind: "img"}}}
	req := taskRequest(node, "r")
	if err := svc.prepareVideoReferences(ctx, node, nil, nil, &req); err == nil {
		t.Fatal("资产读取失败被静默忽略")
	}
	node.Video = &VideoParamsDTO{Mode: "frames", FirstFrameAssetID: "first", LastFrameAssetID: "last"}
	node.Attachments = append(node.Attachments, AttachmentDTO{AssetID: "first", Kind: "img"}, AttachmentDTO{AssetID: "last", Kind: "img"})
	reader.ids = nil
	req = taskRequest(node, "r")
	req.Input = "两帧过渡"
	if err := svc.prepareVideoReferences(ctx, node, nil, nil, &req); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(reader.ids, []string{"first", "last"}) {
		t.Fatal("首尾帧读取了未选择的素材")
	}
	req = taskRequest(node, "r")
	req.Input = "{{参考图:private}}"
	if err := svc.prepareVideoReferences(ctx, node, nil, nil, &req); err == nil {
		t.Fatal("不在当前选帧中的引用未被拦截")
	}
}

func TestVideoParamsPersistAndCapabilitiesContainNoSecrets(t *testing.T) {
	ctx := testWorkflowContext()
	svc := newTestService(t)
	detail, err := svc.Create(ctx, "参考图持久化")
	if err != nil {
		t.Fatal(err)
	}
	seed := int64(999999999999999)
	params := &VideoParamsDTO{Mode: "omni", Seed: &seed, DurationSec: 10, AspectRatio: "1:1", Resolution: "1080p", FirstFrameAssetID: "first", LastFrameAssetID: "last"}
	node := NodeDTO{ID: "v", Role: roleVideo, Video: params, Input: "{{参考图:first}}"}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "参考图持久化", Nodes: []NodeDTO{node}}); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Get(ctx, detail.Workflow.ID)
	if err != nil || !reflect.DeepEqual(got.Workflow.Nodes[0].Video, params) {
		t.Fatalf("参数未完整持久化: %v", err)
	}
	dto := videoModelReadiness(VideoModelDTO{Protocol: "autodl-minimax-h3", Base: "https://autodl.art", Model: "minimax_h3_lightx2v_no_pic"}, "private-test-token")
	data, _ := json.Marshal(dto)
	if len(dto.Modes) != 3 || dto.DefaultMode != "text" || !dto.Ready || strings.Contains(string(data), "private-test-token") {
		t.Fatal("能力返回错误或密钥泄露")
	}
	if taskRequest(node, "r").Video.Seed == nil || *taskRequest(node, "r").Video.Seed != seed {
		t.Fatal("任务参数适配丢失种子")
	}
}

type capturingReferenceVideo struct {
	req   contract.VideoRequestDTO
	calls int
}

func (v *capturingReferenceVideo) Name() string { return "参考图链路测试" }
func (v *capturingReferenceVideo) GenerateVideo(_ context.Context, req contract.VideoRequestDTO) (contract.VideoMediaDTO, int, error) {
	v.req = req
	v.calls++
	return contract.VideoMediaDTO{Mime: "video/mp4", Data: []byte("测试视频")}, 0, nil
}

func TestVideoRunnerPassesUpstreamInputReferencesAndParams(t *testing.T) {
	ctx := testWorkflowContext()
	user, _ := ctxutil.CurrentUser(ctx)
	svc := newTestService(t)
	reader := &referenceAssetReader{owner: user.ID}
	svc.assets = reader
	generator := &capturingReferenceVideo{}
	svc.resolveVideo = func(string) videoGenerator { return generator }
	svc.assetSink = &fakeAssetSink{}
	detail, err := svc.Create(ctx, "图文输入链路")
	if err != nil {
		t.Fatal(err)
	}
	nodes := []NodeDTO{
		{ID: "input", Role: "input", IO: true, Input: "一只泰迪在跳舞"},
		{ID: "video", Role: roleVideo, Model: "test", Input: "不该发送的本地旧输入", Video: &VideoParamsDTO{Mode: "omni", Resolution: "1080p", DurationSec: 10}, Attachments: []AttachmentDTO{{AssetID: "dog", Name: "角色.png", Kind: "img"}}},
	}
	if err := svc.Save(ctx, detail.Workflow.ID, SaveReq{Name: "图文输入链路", Nodes: nodes, Edges: []EdgeDTO{{From: "input", To: "video"}}}); err != nil {
		t.Fatal(err)
	}
	run := runToEnd(t, svc, detail.Workflow.ID)
	if run.Status != "done" || generator.calls != 1 || generator.req.Prompt != "一只泰迪在跳舞" || len(generator.req.Images) != 1 || generator.req.Images[0].AssetID != "dog" || generator.req.Params.Resolution != "1080p" || generator.req.Params.Mode != "omni" || run.States["video"].OutputAssetID == "" {
		t.Fatalf("完整工作流传参错误: %+v / %+v", run, generator.req)
	}
}
