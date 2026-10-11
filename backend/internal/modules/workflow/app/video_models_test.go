package app

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"slices"
	"strings"
	"testing"

	"backend/internal/pkg/netguard"
)

type testVideoResolver struct{ calls int }

func TestVideoMockIsRetiredWithoutDeletingHistory(t *testing.T) {
	reg, err := newVideoModelRegistry(newFileUserVideoModelStore(t.TempDir()), []PlatformVideo{{
		Name: "Legacy", Protocol: " MOCK ", Models: []string{"demo"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	reg.users = []userVideoModel{{ID: "old", OwnerID: 101, Name: "历史模拟配置", Protocol: "mock", Model: "demo"}}
	if list := reg.List(101); list == nil || len(list) != 0 {
		t.Fatalf("无真实模型时应返回空数组，不展示任何模拟入口: %+v", list)
	}
	if len(reg.users) != 1 || reg.users[0].Name != "历史模拟配置" {
		t.Fatal("隐藏旧配置不应删除用户数据")
	}
	if slices.Contains(videoProtocols(), videoProtocolMock) || len(videoProtocols()) == 0 {
		t.Fatal("公开协议列表应保留真实驱动并移除 mock")
	}
	for _, ref := range []string{"mock", "platform:Legacy:demo", "user:old"} {
		if _, _, err := reg.Resolve(ref, 101).GenerateVideo(context.Background(), videoRequest{}); !errors.Is(err, ErrVideoModelNotFound) {
			t.Fatalf("旧模拟引用 %s 不应继续运行: %v", ref, err)
		}
	}
	for _, protocol := range []string{"mock", " MOCK "} {
		req := UserVideoModelReq{Name: "模拟", Protocol: protocol, Base: "https://example.com", Model: "demo"}
		if _, err := reg.Create(req, 101); !errors.Is(err, ErrInvalidVideoModel) {
			t.Fatalf("不允许重新添加模拟协议: %v", err)
		}
		if _, err := reg.Update("old", req, 101); !errors.Is(err, ErrInvalidVideoModel) {
			t.Fatalf("不允许通过修改保留模拟协议: %v", err)
		}
	}
}

func TestVideoAnonymousRequestCannotFallBackToMock(t *testing.T) {
	svc := newTestService(t)
	if _, _, err := svc.videoProviderFor(context.Background(), "mock").GenerateVideo(context.Background(), videoRequest{}); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("匿名请求不应回落模拟生成: %v", err)
	}
}

func (r *testVideoResolver) LookupIPAddr(context.Context, string) ([]net.IPAddr, error) {
	r.calls++
	return []net.IPAddr{{IP: net.ParseIP("198.18.0.42")}}, nil
}

func TestVideoRegistryInjectsResolver(t *testing.T) {
	resolver := &testVideoResolver{}
	const modelID = "minimax_h3_lightx2v_no_pic"
	reg, err := newVideoModelRegistry(newFileUserVideoModelStore(t.TempDir()), []PlatformVideo{{
		Name: "AutoDL", Protocol: "autodl-minimax-h3", Base: "https://autodl.art", Key: "test-secret", Models: []string{modelID},
	}}, resolver)
	if err != nil {
		t.Fatal(err)
	}
	model, err := reg.Create(UserVideoModelReq{Name: "自定义", Protocol: "autodl-minimax-h3", Base: "https://autodl.art", Key: "test-secret", Model: modelID}, 101)
	if err != nil {
		t.Fatal(err)
	}
	reg.List(101)
	if resolver.calls != 0 {
		t.Fatal("列出/保存模型不应访问网络")
	}
	for _, ref := range []string{"platform:AutoDL:" + modelID, model.Ref} {
		_, _, err := reg.Resolve(ref, 101).GenerateVideo(context.Background(), videoRequest{Prompt: "镜头"})
		if !errors.Is(err, netguard.ErrFakeIP) || strings.Contains(err.Error(), "test-secret") {
			t.Fatalf("驱动未使用注入的 DNS 或泄露密钥: %v", err)
		}
	}
	if resolver.calls != 2 {
		t.Fatalf("平台和用户模型都应注入解析器，且不重复提交: %d", resolver.calls)
	}
}

func TestMiniMaxH3ModelRegistry(t *testing.T) {
	store := newFileUserVideoModelStore(t.TempDir())
	platforms := []PlatformVideo{{Name: "AutoDL", Protocol: "autodl-minimax-h3", Base: "https://autodl.art", Models: []string{"minimax_h3_lightx2v_no_pic"}}}
	reg, err := newVideoModelRegistry(store, platforms)
	if err != nil {
		t.Fatal(err)
	}
	req := UserVideoModelReq{Name: "H3 视频", Protocol: "autodl-minimax-h3", Base: "https://autodl.art", Model: "minimax_h3_lightx2v_no_pic", Key: "test-secret-token"}
	model, err := reg.Create(req, 101)
	if err != nil || model.Protocol != req.Protocol {
		t.Fatalf("创建失败: %+v %v", model, err)
	}
	data, _ := json.Marshal(model)
	if strings.Contains(string(data), req.Key) {
		t.Fatal("视频模型 DTO 泄露完整密钥")
	}
	if !strings.Contains(reg.Resolve(model.Ref, 101).Name(), "MiniMax H3") {
		t.Fatal("用户 H3 模型未解析为真实驱动")
	}
	req.Key = ""
	req.Name = "重命名"
	if _, err := reg.Update(model.ID, req, 101); err != nil {
		t.Fatal(err)
	}
	loaded, err := newVideoModelRegistry(store, platforms)
	if err != nil || len(loaded.users) != 1 || loaded.users[0].Key != "test-secret-token" {
		t.Fatalf("模型持久化或留空保留密钥失败: %v", err)
	}
	for _, ref := range []string{model.Ref, "user:missing", "platform:AutoDL:unknown", "invalid", "platform:missing:minimax_h3_lightx2v_no_pic"} {
		if _, _, err := loaded.Resolve(ref, 202).GenerateVideo(context.Background(), videoRequest{Prompt: "镜头"}); !errors.Is(err, ErrVideoModelNotFound) {
			t.Fatalf("无效/跨用户引用不能回落付费模型: %v", err)
		}
	}
	for _, m := range loaded.List(101) {
		if m.Source == "platform" && (!strings.Contains(m.Name, "不可生成") || strings.Contains(m.Name, "走模拟")) {
			t.Fatal("平台缺密钥提示错误")
		}
	}
	if _, _, err := loaded.Resolve("platform:AutoDL:minimax_h3_lightx2v_no_pic", 101).GenerateVideo(context.Background(), videoRequest{Prompt: "镜头"}); err == nil || !strings.Contains(err.Error(), "Token") {
		t.Fatalf("缺密钥不应模拟成功: %v", err)
	}
	for _, base := range []string{"http://autodl.art", "https://127.0.0.1", "https://localhost"} {
		req.Base = base
		if _, err := reg.Create(req, 101); !errors.Is(err, ErrInvalidVideoModel) {
			t.Fatalf("非法模型地址被接受: %v", err)
		}
	}
}

func TestPlatformVideoUsesSystemKeyWithoutUserModel(t *testing.T) {
	const systemKey = "test-system-secret-not-for-browser"
	const workflowID = "minimax_h3_lightx2v_no_pic"
	reg, err := newVideoModelRegistry(newFileUserVideoModelStore(t.TempDir()), []PlatformVideo{{
		Name: "AutoDL", Protocol: "autodl-minimax-h3", Base: "https://autodl.art", Key: systemKey, Models: []string{workflowID},
	}})
	if err != nil {
		t.Fatal(err)
	}
	listed := reg.List(101)
	if len(listed) != 1 || listed[0].Source != "platform" || !listed[0].Ready || listed[0].KeyMasked != "" {
		t.Fatal("已配置系统密钥时应直接提供就绪的平台模型，不下发密钥")
	}
	data, err := json.Marshal(listed)
	if err != nil || strings.Contains(string(data), systemKey) {
		t.Fatal("系统密钥不能进入模型列表响应")
	}
	if err := videoConfigError(context.Background(), reg.Resolve(listed[0].Ref, 101)); err != nil {
		t.Fatalf("平台引用应直接解析系统密钥，无需用户填写 Token: %v", err)
	}
	// 自定义地址没有凭证时不能借用系统密钥，避免把系统凭证发送到用户控制的接口。
	_, err = reg.Create(UserVideoModelReq{Name: "自己的 H3", Protocol: "autodl-minimax-h3", Base: "https://custom.example.com", Model: workflowID}, 101)
	if err == nil || len(reg.users) != 0 {
		t.Fatal("无密钥的自定义模型不能继承系统密钥或落盘")
	}
}
