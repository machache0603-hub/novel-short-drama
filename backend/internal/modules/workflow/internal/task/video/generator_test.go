package video

import (
	"bytes"
	"context"
	"errors"
	"image/gif"
	"reflect"
	"strings"
	"testing"
)

func TestPlaceholderGIF(t *testing.T) {
	data, err := renderPlaceholderGIF("分镜提示词")
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := gif.DecodeAll(bytes.NewReader(data))
	if err != nil || len(decoded.Image) != 12 || decoded.Config.Width != 320 || decoded.Config.Height != 180 {
		t.Fatalf("占位动图错误: %v", err)
	}
	again, err := renderPlaceholderGIF("分镜提示词")
	if err != nil || !bytes.Equal(data, again) {
		t.Fatal("同一提示词的占位动图不稳定")
	}
}

func TestGeneratorRegistry(t *testing.T) {
	if !reflect.DeepEqual(Protocols(), []string{ProtocolMiniMaxH3, "mock", "seedance-video-tasks"}) {
		t.Fatal("协议列表错误")
	}
	for _, protocol := range []string{"mock", " MOCK "} {
		g := NewGenerator(protocol, "", "", "自定义模型")
		if !strings.Contains(g.Name(), "自定义模型") {
			t.Fatal("模型展示名丢失")
		}
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		if _, _, err := g.GenerateVideo(ctx, RequestDTO{}); !errors.Is(err, context.Canceled) {
			t.Fatalf("未响应取消: %v", err)
		}
	}
	for _, protocol := range []string{"unknown", ""} {
		if _, _, err := NewGenerator(protocol, "", "", "").GenerateVideo(context.Background(), RequestDTO{}); err == nil {
			t.Fatal("未知协议不应模拟成功")
		}
	}
	g := NewGenerator(ProtocolMiniMaxH3, "https://autodl.art", "", "minimax_h3_lightx2v_no_pic")
	if !strings.Contains(g.Name(), "MiniMax H3") {
		t.Fatal("H3 未注册为真实视频驱动")
	}
	if _, _, err := g.GenerateVideo(context.Background(), RequestDTO{Prompt: "小猫"}); err == nil || !strings.Contains(err.Error(), "Token") {
		t.Fatalf("真实视频驱动缺少 Key 不能静默模拟: %v", err)
	}
}
