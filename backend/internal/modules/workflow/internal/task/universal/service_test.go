package universal

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"errors"
	"reflect"
	"testing"
)

type fakeGenerator struct {
	ctx                context.Context
	instruction, input string
	images             []contract.MediaInputDTO
	err                error
	calls              int
}

func (*fakeGenerator) Name() string { return "测试模型" }
func (g *fakeGenerator) Generate(ctx context.Context, instruction, input string, images []contract.MediaInputDTO) (contract.ResultDTO, error) {
	g.ctx, g.instruction, g.input, g.images = ctx, instruction, input, images
	g.calls++
	return contract.ResultDTO{Output: "任务产出", Tokens: 19}, g.err
}

func TestExecute(t *testing.T) {
	ctx := context.Background()
	generator := &fakeGenerator{}
	svc := New(generator)
	req := contract.RequestDTO{Instructions: "独立指令", Prompt: "独立提示词", Input: "上游输出", Memory: "[共享记忆池]设定", Images: []contract.MediaInputDTO{{Name: "参考图", Mime: "image/png", Data: []byte{1}}}}
	result, err := svc.Execute(ctx, req)
	if err != nil || result.Output != "任务产出" || result.Tokens != 19 {
		t.Fatalf("模型结果错误: %+v %v", result, err)
	}
	if generator.ctx != ctx || generator.input != req.Input || !reflect.DeepEqual(generator.images, req.Images) {
		t.Fatal("上下文、输入或参考图传递错误")
	}
	if generator.instruction != contract.BuildInstruction(req.Instructions, req.Prompt, req.Memory) {
		t.Fatal("提示词组装错误")
	}
	meta := svc.Metadata(ctx, contract.RequestDTO{Title: "任务"})
	if meta.SkipImages || meta.SkipAttachments || meta.AllowAudio || meta.StartMessage != "「任务」开始执行(接入 测试模型)" {
		t.Fatalf("任务元数据错误: %+v", meta)
	}
	failure := errors.New("模型失败")
	generator.err = failure
	if _, err := svc.Execute(ctx, req); !errors.Is(err, failure) {
		t.Fatalf("错误链丢失: %v", err)
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := svc.Execute(canceled, req); !errors.Is(err, context.Canceled) || generator.calls != 2 {
		t.Fatalf("取消后不应请求模型: %v", err)
	}
}
