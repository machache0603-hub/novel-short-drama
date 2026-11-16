package agent

import (
	"backend/internal/pkg/chat"
	"encoding/json"
	"fmt"
	"testing"
)

func TestHistoryKeepsWholeCurrentToolRound(t *testing.T) {
	thread := ThreadDTO{Messages: []MessageDTO{{Role: "user", Content: "当前问题"}}}
	for i := 0; i < 12; i++ {
		id := fmt.Sprint(i)
		thread.Messages = append(thread.Messages, MessageDTO{Role: "assistant", Calls: []chat.Call{{ID: id, Name: "docs.search", Arguments: json.RawMessage(`{"query":"x"}`)}}}, MessageDTO{Role: "tool", CallID: id, Content: "检索数据"})
	}
	request := history(thread)
	if len(request) != 25 || request[0].Content != "当前问题" {
		t.Fatal("current tool round truncated", len(request))
	}
	thread.Messages = append(thread.Messages, MessageDTO{Role: "assistant", Calls: []chat.Call{{ID: "incomplete", Name: "docs.search", Arguments: json.RawMessage(`{}`)}}})
	request = history(thread)
	if len(request) != 25 {
		t.Fatal("unanswered call leaked into model history", len(request))
	}
}
