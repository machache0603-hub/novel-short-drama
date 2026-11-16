package agent

import (
	"encoding/json"
	"slices"
	"testing"
)

func TestCanvasEditRequiresOperateAndValidCommandShape(t *testing.T) {
	s, _, ctx, _ := fixture(t)
	ask, _ := s.Catalog(ctx, "storyboard-flow", "ask")
	operate, _ := s.Catalog(ctx, "storyboard-flow", "operate")
	if slices.ContainsFunc(ask.Tools, func(tool ToolDTO) bool { return tool.Risk != "read" }) {
		t.Fatal("write tool in ask")
	}
	index := slices.IndexFunc(operate.Tools, func(tool ToolDTO) bool { return tool.Name == "canvas.apply_commands" })
	if index < 0 {
		t.Fatal("missing edit tool")
	}
	tool := operate.Tools[index]
	if tool.Confirm != "always" || tool.Risk != "edit" || tool.Side != "client" {
		t.Fatal(tool)
	}
	for _, raw := range []string{`{"commands":[{"type":"generate","id":"n"}]}`, `{"commands":[{"type":"update_node","title":"missing id"}]}`, `{"commands":[{"type":"arrange","wallet":"free"}]}`, `{"commands":[{"type":"update_node","id":"n","params":{"firstFrameAssetId":"private"}}]}`} {
		if s.registry.validateCall(tool, json.RawMessage(raw)) == nil {
			t.Fatal("unsafe command accepted", raw)
		}
	}
	if err := s.registry.validateCall(tool, json.RawMessage(`{"commands":[{"type":"create_node","kind":"video","id":"new","title":"新任务"},{"type":"connect","from":"n","to":"new"}]}`)); err != nil {
		t.Fatal(err)
	}
	for _, tool := range operate.Tools {
		if tool.Risk == "generate" {
			t.Fatal("generate tool registered")
		}
	}
}
