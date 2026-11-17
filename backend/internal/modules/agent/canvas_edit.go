package agent

import (
	"encoding/json"
	"slices"
)

func registerCanvasEdit(r *registry) {
	r.skills = append(r.skills, SkillDTO{ID: "canvas-edit", Title: "画布操作", SystemPrompt: "用户选择操作模式才可修改画布。所有改动必须调用 canvas.apply_commands，一组命令先预览，用户点击应用才执行，拒绝则不做任何修改。新建任务可指定临时 id 供同组后续连线引用。只允许标题、正文、可见模型和模型参数、连线、分组、整理、定位、选择；绝不能生成、上传、提交批次、修改账务或服务商配置。", Tools: []string{"canvas.apply_commands"}, Modes: []string{"operate"}, Pages: []string{"storyboard-flow"}, EnabledByDefault: true})
	schema := `{"type":"object","properties":{"commands":{"type":"array","minItems":1,"maxItems":100,"items":{"type":"object","properties":{"type":{"type":"string","enum":["create_node","update_node","connect","disconnect","delete_nodes","group","arrange","focus","select"]},"kind":{"type":"string","enum":["text","input","output","work","universal","image","video"]},"id":{"type":"string","minLength":1,"maxLength":128},"title":{"type":"string","minLength":1,"maxLength":160},"input":{"type":"string","maxLength":32000},"model":{"type":"string","maxLength":128},"name":{"type":"string","maxLength":160},"from":{"type":"string","minLength":1,"maxLength":128},"to":{"type":"string","minLength":1,"maxLength":128},"ids":{"type":"array","minItems":1,"maxItems":500,"items":{"type":"string","minLength":1,"maxLength":128}},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"}},"required":["x","y"],"additionalProperties":false},"params":{"type":"object","properties":{"aspectRatio":{"type":"string","maxLength":128},"durationSec":{"type":"integer"},"resolution":{"type":"string","maxLength":128},"quality":{"type":"string","maxLength":128},"mode":{"type":"string","maxLength":128},"seed":{"type":"integer"},"generateAudio":{"type":"boolean"},"cameraMovement":{"type":"string","maxLength":128}},"additionalProperties":false}},"required":["type"],"additionalProperties":false}}},"required":["commands"],"additionalProperties":false}`
	r.tools["canvas.apply_commands"] = ToolDTO{Tool: toolSpec("canvas.apply_commands", "预览一组画布编辑命令，必须等用户点击应用。kind=text即文字工作任务；create_node.id是可供后续命令引用的临时编号。", schema), Side: "client", Risk: "edit", Confirm: "always", Scopes: []string{"canvas"}}
	if r.validators == nil {
		r.validators = map[string]func(json.RawMessage) error{}
	}
	r.validators["canvas.apply_commands"] = validateCommands
}
func validateCommands(raw json.RawMessage) error {
	var in struct {
		Commands []map[string]json.RawMessage `json:"commands"`
	}
	if json.Unmarshal(raw, &in) != nil {
		return argProblem("commands 应为命令对象数组")
	}
	allowed := map[string][]string{"create_node": {"type", "kind", "id", "title", "input", "model", "position", "params"}, "update_node": {"type", "id", "title", "input", "model", "params"}, "connect": {"type", "from", "to"}, "disconnect": {"type", "from", "to"}, "delete_nodes": {"type", "ids"}, "group": {"type", "ids", "name"}, "arrange": {"type"}, "focus": {"type", "id"}, "select": {"type", "ids"}}
	required := map[string][]string{"create_node": {"kind"}, "update_node": {"id"}, "connect": {"from", "to"}, "disconnect": {"from", "to"}, "delete_nodes": {"ids"}, "group": {"ids"}, "focus": {"id"}, "select": {"ids"}}
	for index, command := range in.Commands {
		var kind string
		_ = json.Unmarshal(command["type"], &kind)
		keys, ok := allowed[kind]
		if !ok {
			return argProblem("commands[%d].type 不支持：%s", index, bounded(kind, 40))
		}
		for _, key := range required[kind] {
			if len(command[key]) == 0 {
				return argProblem("commands[%d]（%s）缺少字段 %s", index, kind, key)
			}
		}
		names := make([]string, 0, len(command))
		for key := range command {
			names = append(names, key)
		}
		slices.Sort(names)
		for _, key := range names {
			if !slices.Contains(keys, key) {
				return argProblem("commands[%d]（%s）不支持字段 %s", index, kind, bounded(key, 40))
			}
		}
	}
	return nil
}
