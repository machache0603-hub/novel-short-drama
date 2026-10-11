package image

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"context"
	"errors"
	"testing"
)

func TestExecute(t *testing.T) {
	svc := New()
	ctx := context.Background()
	if _, err := svc.Execute(ctx, contract.RequestDTO{}); err == nil {
		t.Fatal("无图且无驱动必须拒绝，不返回模拟成功")
	}
	result, err := svc.Execute(ctx, contract.RequestDTO{Input: "不输出生图草稿", Attachments: []contract.AttachmentDTO{{Name: "图一.png", Kind: "img"}}})
	if err != nil || result.Output != "【图片】图一.png" || result.Tokens != 0 {
		t.Fatalf("当前图输出错误: %+v %v", result, err)
	}
	if _, err := svc.Execute(ctx, contract.RequestDTO{Attachments: []contract.AttachmentDTO{{Name: "a", Kind: "img"}, {Name: "b", Kind: "img"}}}); err == nil {
		t.Fatal("不可输出多张图片")
	}
	if !svc.Metadata(ctx, contract.RequestDTO{}).SkipAttachments {
		t.Fatal("图片块不消费参考草稿")
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := svc.Execute(canceled, contract.RequestDTO{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("未响应取消: %v", err)
	}
}
