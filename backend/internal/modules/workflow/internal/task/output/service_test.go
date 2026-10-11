package output

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"errors"
	"testing"
)

func TestExecute(t *testing.T) {
	svc := New()
	for _, tt := range []struct{ name, input, prompt, want string }{
		{"优先正文", "上游正文", "备用提示词", "上游正文"},
		{"提示词回落", "", "备用提示词", "备用提示词"},
		{"空节点", "", "", ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			result, err := svc.Execute(context.Background(), contract.RequestDTO{Input: tt.input, Prompt: tt.prompt, Instructions: "不应调用模型", Memory: "不应改变直通内容"})
			if err != nil || result.Output != tt.want || result.Tokens != 0 || result.OutputAssetID != "" {
				t.Fatalf("直通输出错误: %+v %v", result, err)
			}
		})
	}
	meta := svc.Metadata(context.Background(), contract.RequestDTO{Title: "测试"})
	if !meta.SkipImages || meta.SkipAttachments || meta.AllowAudio || meta.StartMessage == "" {
		t.Fatalf("附件策略错误: %+v", meta)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := svc.Execute(ctx, contract.RequestDTO{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("未响应取消: %v", err)
	}
}
