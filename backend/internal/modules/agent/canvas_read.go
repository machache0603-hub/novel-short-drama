package agent

func registerCanvasRead(r *registry) {
	r.skills = append(r.skills, SkillDTO{ID: "canvas-read", Title: "画布只读分析", SystemPrompt: "分析画布时使用画布只读工具核对任务，不能凭摘要猜测正文。失败原因使用工具返回的本站文案，不展示内部服务商诊断。", Tools: []string{"canvas.summary", "canvas.read_nodes", "canvas.find_nodes", "canvas.node_status"}, Modes: []string{"ask", "operate"}, Pages: []string{"storyboard-flow"}, EnabledByDefault: true})
	for _, t := range []struct{ name, description, schema string }{
		{"canvas.summary", "读取当前画布摘要，不包含提示词或素材", `{"type":"object","properties":{},"additionalProperties":false}`},
		{"canvas.read_nodes", "按ID读取任务正文和参数；不读取素材内容", `{"type":"object","properties":{"ids":{"type":"array","minItems":1,"maxItems":20,"items":{"type":"string","maxLength":128}}},"required":["ids"],"additionalProperties":false}`},
		{"canvas.find_nodes", "搜索当前画布的任务名与完整正文", `{"type":"object","properties":{"query":{"type":"string","minLength":1,"maxLength":500}},"required":["query"],"additionalProperties":false}`},
		{"canvas.node_status", "按ID读取当前状态及本站失败说明", `{"type":"object","properties":{"id":{"type":"string","minLength":1,"maxLength":128}},"required":["id"],"additionalProperties":false}`},
	} {
		r.tools[t.name] = ToolDTO{Tool: toolSpec(t.name, t.description, t.schema), Side: "client", Risk: "read", Confirm: "never", Scopes: []string{"canvas"}}
	}
}
