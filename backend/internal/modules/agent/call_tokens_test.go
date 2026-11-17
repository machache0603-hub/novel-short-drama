package agent

import (
	"context"
	"testing"

	"backend/internal/pkg/chat"
	"backend/internal/pkg/meter"
)

// 每次模型调用的输入 / 输出 Token 随助手消息的 modelCall 保存并返回给界面；上游未报告时为空（不按 0 推断）。
func TestModelCallKeepsReportedTokenUsage(t *testing.T) {
	s, engine, ctx, thread := fixture(t)
	in, out := 1200, 300
	calls := 0
	engine.invoke = func(context.Context, chat.Request, int64, func(chat.Event)) (chat.Result, error) {
		calls++
		if calls == 1 {
			return chat.Result{Message: chat.Message{Role: "assistant", Content: "有用量"}, Usage: meter.TokenUsage{Input: &in, Output: &out}, CostMicros: 5}, nil
		}
		return chat.Result{Message: chat.Message{Role: "assistant", Content: "无用量"}, CostMicros: 5}, nil
	}
	for i := 0; i < 2; i++ {
		if err := s.Run(ctx, thread.ID, sendReq(), func(EventDTO) {}); err != nil {
			t.Fatal(err)
		}
	}
	saved, err := s.Get(ctx, thread.ID)
	if err != nil {
		t.Fatal(err)
	}
	var reported, missing *ModelCallDTO
	for _, m := range saved.Messages {
		switch m.Content {
		case "有用量":
			reported = m.ModelCall
		case "无用量":
			missing = m.ModelCall
		}
	}
	if reported == nil || reported.InputTokens == nil || *reported.InputTokens != 1200 || reported.OutputTokens == nil || *reported.OutputTokens != 300 {
		t.Fatal("reported token usage not kept on the model call", reported)
	}
	if missing == nil || missing.InputTokens != nil || missing.OutputTokens != nil {
		t.Fatal("unreported usage must stay empty, not zero", missing)
	}
}
