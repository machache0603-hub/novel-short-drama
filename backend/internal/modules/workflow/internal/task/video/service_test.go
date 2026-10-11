package video

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
)

type fakeGenerator struct {
	req    RequestDTO
	ctx    context.Context
	mime   string
	calls  int
	err    error
	cancel context.CancelFunc
}

func (*fakeGenerator) Name() string { return "测试视频" }
func (g *fakeGenerator) GenerateVideo(ctx context.Context, req RequestDTO) (MediaDTO, int, error) {
	g.ctx, g.req = ctx, req
	g.calls++
	if g.cancel != nil {
		g.cancel()
	}
	return MediaDTO{Mime: g.mime, Data: []byte{1, 2, 3}}, 42, g.err
}

type fakeSink struct {
	dir, name string
	savedName string
	data      []byte
	ctx       context.Context
	calls     int
	err       error
}

func (s *fakeSink) SaveAsset(ctx context.Context, dir, name string, data []byte) (string, string, error) {
	s.ctx, s.dir, s.name, s.data = ctx, dir, name, data
	s.calls++
	if s.savedName != "" {
		return "asset_video", s.savedName, s.err
	}
	return "asset_video", name, s.err
}

func TestExecuteVideo(t *testing.T) {
	for _, tt := range []struct{ mime, ext string }{{"image/gif", ".gif"}, {"video/webm", ".webm"}, {"video/mp4", ".mp4"}} {
		t.Run(tt.mime, func(t *testing.T) {
			ctx := context.Background()
			generator := &fakeGenerator{mime: tt.mime}
			sink := &fakeSink{}
			svc := New(generator, sink)
			req := contract.RequestDTO{Title: "成片", RunID: "rn_test", Instructions: "角色约束", Prompt: "镜头提示", Input: "上游正文", Memory: "共享设定", Video: ParamsDTO{DurationSec: 5, AspectRatio: "9:16", Resolution: "720p"}, Images: []contract.MediaInputDTO{{Name: "分镜图", Data: []byte{4}}}, Audios: []contract.MediaInputDTO{{Name: "配音", Data: []byte{5}}}}
			result, err := svc.Execute(ctx, req)
			if err != nil || result.OutputAssetID != "asset_video" || result.OutputMime != tt.mime || result.Tokens != 42 {
				t.Fatalf("生成结果错误: %+v %v", result, err)
			}
			if generator.ctx != ctx || sink.ctx != ctx || generator.req.Prompt != contract.BuildInstruction(req.Instructions, req.Prompt, req.Memory)+"\n\n"+req.Input {
				t.Fatal("上下文或提示词未完整传递")
			}
			if !reflect.DeepEqual(generator.req.Images, req.Images) || !reflect.DeepEqual(generator.req.Audios, req.Audios) || generator.req.Params != req.Video {
				t.Fatal("参考图、音频或参数丢失")
			}
			if result.VideoSnapshot == nil || result.VideoSnapshot.Prompt != generator.req.Prompt || result.VideoSnapshot.Params != generator.req.Params || !reflect.DeepEqual(result.VideoSnapshot.References, []string{"分镜图", "配音"}) {
				t.Fatal("生成快照应保存实际请求与参考素材原名")
			}
			if sink.dir != OutputDir || sink.name != "成片"+tt.ext || !reflect.DeepEqual(sink.data, []byte{1, 2, 3}) {
				t.Fatalf("产物保存错误: %+v", sink)
			}
			meta := svc.Metadata(ctx, req)
			if !meta.AllowAudio || meta.SkipAttachments || meta.SkipImages || !strings.Contains(meta.StartMessage, "时长 5s · 宽高比 9:16 · 分辨率 720p") {
				t.Fatalf("视频元数据错误: %+v", meta)
			}
		})
	}
}

func TestVideoUsesUpstreamAsPrompt(t *testing.T) {
	g := &fakeGenerator{}
	sink := &fakeSink{}
	_, err := New(g, sink).Execute(context.Background(), contract.RequestDTO{Input: "完整上游提示词"})
	if err != nil || g.req.Prompt != "完整上游提示词" {
		t.Fatalf("上游提示词被改写: %q %v", g.req.Prompt, err)
	}
}

func TestVideoFailuresAndCancellation(t *testing.T) {
	failure := errors.New("外部能力失败")
	t.Run("生成失败不写入", func(t *testing.T) {
		g := &fakeGenerator{err: failure}
		sink := &fakeSink{}
		if _, err := New(g, sink).Execute(context.Background(), contract.RequestDTO{}); !errors.Is(err, failure) || sink.calls != 0 {
			t.Fatalf("生成失败仍写入或错误链丢失: %v", err)
		}
	})
	t.Run("资产写入失败", func(t *testing.T) {
		if _, err := New(&fakeGenerator{}, &fakeSink{err: failure}).Execute(context.Background(), contract.RequestDTO{}); !errors.Is(err, failure) {
			t.Fatalf("错误链丢失: %v", err)
		}
	})
	t.Run("缺少资产模块", func(t *testing.T) {
		if _, err := New(&fakeGenerator{}, nil).Execute(context.Background(), contract.RequestDTO{}); err == nil {
			t.Fatal("缺少资产模块应失败")
		}
	})
	t.Run("已取消不生成", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		g := &fakeGenerator{}
		sink := &fakeSink{}
		if _, err := New(g, sink).Execute(ctx, contract.RequestDTO{}); !errors.Is(err, context.Canceled) || g.calls != 0 || sink.calls != 0 {
			t.Fatalf("取消后仍执行: %v", err)
		}
	})
	t.Run("生成中取消不落库", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		g := &fakeGenerator{cancel: cancel}
		sink := &fakeSink{}
		if _, err := New(g, sink).Execute(ctx, contract.RequestDTO{}); !errors.Is(err, context.Canceled) || sink.calls != 0 {
			t.Fatalf("取消后仍落库: %v", err)
		}
	})
}

func TestVideoOutputUsesSavedAssetName(t *testing.T) {
	sink := &fakeSink{savedName: "镜头一 (2).mp4"}
	result, err := New(&fakeGenerator{mime: "video/mp4"}, sink).Execute(context.Background(), contract.RequestDTO{Title: "镜头一", RunID: "rn_internal"})
	if err != nil || sink.name != "镜头一.mp4" || !strings.Contains(result.Output, "工作流产物/镜头一 (2).mp4") || strings.Contains(result.Output, "rn_internal") {
		t.Fatalf("output filename mismatch: %+v %v", result, err)
	}
}
