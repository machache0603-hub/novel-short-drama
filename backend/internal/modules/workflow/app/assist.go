package app

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

// Assist AI 助手:
//   - mode=node   按用户描述生成一个任务节点(标题 + 指令);
//   - mode=create-nodes 解析用户意图,规划多个可插入画布的任务节点;
//   - mode=polish 按用户要求润色一条既有任务指令。
//   - mode=classify-preset-kind 检测角色卡导入资料属于人物、场景还是道具。
//
// 未配置可用平台 AI Key 时返回内置检测结果,保证功能可用。
func (s *service) assist(ctx context.Context, req AssistReq) (AssistResp, error) {
	_, err := workflowUser(ctx)
	if err != nil {
		return AssistResp{}, err
	}
	prompt := strings.TrimSpace(req.Prompt)
	if req.Mode == "classify-preset-kind" {
		return s.classifyPresetKinds(ctx, prompt)
	}
	if req.Mode != "node" && req.Mode != "create-nodes" && req.Mode != "polish" {
		return AssistResp{}, ErrInvalidAssist
	}
	ref := strings.TrimSpace(req.Model)
	if ref != "" {
		// 显式选择仅允许当前用户可见的注册模型，失效引用不能静默回落到其他模型。
		found := false
		visibleModels, listErr := s.Models(ctx)
		if listErr != nil {
			return AssistResp{}, listErr
		}
		for _, model := range visibleModels {
			if model.Ref == ref {
				found = true
				break
			}
		}
		if !found {
			return AssistResp{}, fmt.Errorf("assist model: %w", ErrModelNotFound)
		}
	}
	admission, err := s.admitRouteRef(ctx, "text", ref)
	if err != nil {
		return AssistResp{}, err
	}
	if admission != nil {
		defer admission.release()
		ctx = withAdmission(ctx, admission)
	}
	provider := s.providerFor(ctx, ref)
	usageFrom(ctx).model(provider.Name())
	_, isMock := provider.(mockProvider)
	switch req.Mode {
	case "node":
		if prompt == "" {
			return AssistResp{}, ErrInvalidAssist
		}
		if isMock {
			return mockAssistNode(prompt), nil
		}
		system := "你是短剧内容工作流的编排助手。根据用户描述生成一个任务节点,严格只输出 JSON:" +
			`{"title":"任务名(不超过12字)","instr":"给 AI 的操作指令,分条列出,80~200字"}`
		out, _, err := provider.Generate(ctx, system, prompt)
		if err != nil {
			return AssistResp{}, fmt.Errorf("assist node: %w", err)
		}
		var parsed struct {
			Title string `json:"title"`
			Instr string `json:"instr"`
		}
		if j := extractJSON(out); j != "" {
			if err := json.Unmarshal([]byte(j), &parsed); err == nil && parsed.Instr != "" {
				if parsed.Title == "" {
					parsed.Title = clip(prompt, 12)
				}
				return AssistResp{Title: parsed.Title, Instr: parsed.Instr}, nil
			}
		}
		// 模型没按 JSON 输出时兜底:原文当指令
		return AssistResp{Title: clip(prompt, 12), Instr: strings.TrimSpace(out)}, nil

	case "create-nodes":
		if prompt == "" {
			return AssistResp{}, ErrInvalidAssist
		}
		if isMock {
			// 创建节点的类型必须由真实模型理解并返回，不能由服务端猜测。
			return AssistResp{}, ErrInvalidAssist
		}
		system := "你是短剧内容工作流的画布编排助手。把用户要求拆成需要新增到画布的任务节点，" +
			"每个节点必须是一个独立、可执行的任务。严格只输出 JSON，不要解释:" +
			`{"nodes":[{"role":"image|video|work|universal","title":"节点名称(不超过40字)","prompt":"该节点的完整输入/提示词","instructions":"可选的隐藏约束"}]}` +
			"。用户说创建几个节点就返回几个，数量必须为 1 到 12；若用户指定了名称，按指定名称逐一使用。" +
			"图片场景使用 role=image，视频使用 role=video，普通文字处理使用 role=work，综合任务使用 role=universal。" +
			"不要调用工具、不要生成图片、不要输出 Markdown。"
		if base := strings.TrimSpace(req.Instr); base != "" {
			system += "\n当前任务上下文（只用于理解，不要把它重复为节点名称）：\n" + clip(base, 8000)
		}
		out, _, err := provider.Generate(ctx, system, prompt)
		if err != nil {
			return AssistResp{}, fmt.Errorf("assist create-nodes: %w", err)
		}
		var parsed struct {
			Nodes []AssistNodeResult `json:"nodes"`
		}
		if body := extractJSON(out); body != "" {
			_ = json.Unmarshal([]byte(body), &parsed)
		}
		nodes := normalizeAssistNodes(parsed.Nodes)
		if len(nodes) == 0 {
			return AssistResp{}, ErrInvalidAssist
		}
		return AssistResp{Nodes: nodes, Model: provider.Name()}, nil

	case "polish":
		base := strings.TrimSpace(req.Instr)
		if base == "" {
			return AssistResp{}, ErrInvalidAssist
		}
		if isMock {
			return mockAssistPolish(base, prompt), nil
		}
		if prompt == "" {
			prompt = "请优化这条指令,使其更明确、可执行"
		}
		system := "你是提示词工程师。按用户要求改写下面这条工作流任务指令:保持原意,更明确、可执行、分条列出;" +
			"只输出改写后的指令正文,不要任何解释。\n\n[原指令]\n" + base
		out, _, err := provider.Generate(ctx, system, prompt)
		if err != nil {
			return AssistResp{}, fmt.Errorf("assist polish: %w", err)
		}
		return AssistResp{Instr: strings.TrimSpace(out)}, nil

	default:
		return AssistResp{}, ErrInvalidAssist
	}
}

func normalizeAssistNodes(items []AssistNodeResult) []AssistNodeResult {
	if len(items) > 12 {
		items = items[:12]
	}
	result := make([]AssistNodeResult, 0, len(items))
	for i, item := range items {
		role := strings.ToLower(strings.TrimSpace(item.Role))
		switch role {
		case "image", "video", "work", "universal":
		case "图片", "生图", "图像":
			role = "image"
		case "视频":
			role = "video"
		case "万能", "综合":
			role = "universal"
		case "文本", "文字", "普通":
			role = "work"
		default:
			continue
		}
		title := clip(strings.TrimSpace(item.Title), 40)
		prompt := clip(strings.TrimSpace(item.Prompt), 8000)
		if prompt == "" {
			continue
		}
		if title == "" {
			title = strconv.Itoa(i + 1)
		}
		result = append(result, AssistNodeResult{Role: role, Title: title, Prompt: prompt, Instructions: clip(strings.TrimSpace(item.Instructions), 4000)})
	}
	return result
}

type presetKindInput struct {
	Index       int    `json:"index"`
	Name        string `json:"name"`
	Aliases     string `json:"aliases"`
	Description string `json:"description"`
}

func (s *service) classifyPresetKinds(ctx context.Context, prompt string) (AssistResp, error) {
	ctx = context.WithValue(ctx, billingPurposeKey{}, "classification")
	var items []presetKindInput
	if prompt == "" || json.Unmarshal([]byte(prompt), &items) != nil || len(items) == 0 || len(items) > 200 {
		return AssistResp{}, ErrInvalidAssist
	}
	for i := range items {
		if items[i].Index <= 0 {
			items[i].Index = i + 1
		}
		items[i].Name = clip(strings.TrimSpace(items[i].Name), 80)
		items[i].Aliases = clip(strings.TrimSpace(items[i].Aliases), 240)
		items[i].Description = clip(strings.TrimSpace(items[i].Description), 1200)
	}

	// 默认优先选择管理员通过路由组发布的 deepseek-chat；没有时使用当前
	// 可见的第一个平台文本模型，避免绕过管理分组或命中失效引用。
	ref := ""
	if visible, e := s.Models(ctx); e == nil {
		for _, model := range visible {
			if model.Source == "platform" && model.Model == "deepseek-chat" {
				ref = model.Ref
				break
			}
		}
		if ref == "" {
			for _, model := range visible {
				if model.Source == "platform" {
					ref = model.Ref
					break
				}
			}
		}
	}
	admission, err := s.admitRouteRef(ctx, "text", ref)
	if err != nil {
		return AssistResp{}, err
	}
	if admission != nil {
		defer admission.release()
		ctx = withAdmission(ctx, admission)
	}
	provider := s.providerFor(ctx, ref)
	usageFrom(ctx).model(provider.Name())
	if _, mock := provider.(mockProvider); mock {
		return AssistResp{Kinds: heuristicPresetKinds(items), Model: provider.Name()}, nil
	}
	system := "你是影视短剧资料分类器。判断每条资料的主体属于且只能属于以下一种:" +
		"character(人物或人物群体，重点是身份、外貌、性格、关系)、" +
		"scene(地点、空间、环境、建筑区域、天气氛围或可进入的异空间)、" +
		"prop(武器、服装、药物、文书、器具、法宝等具体物件)。" +
		"不要被输入中的 kind/category 或用户选择影响，只依据 name、aliases、description。" +
		"严格只输出 JSON：{\"items\":[{\"index\":1,\"kind\":\"character|scene|prop\",\"reason\":\"不超过30字的依据\"}]}，" +
		"必须覆盖输入中的每个 index，不得增删。"
	input, _ := json.Marshal(items)
	out, _, err := provider.Generate(ctx, system, string(input))
	if err != nil {
		return AssistResp{}, fmt.Errorf("assist classify preset kind: %w", err)
	}
	var parsed struct {
		Items []AssistKindResult `json:"items"`
	}
	if body := extractJSON(out); body != "" {
		_ = json.Unmarshal([]byte(body), &parsed)
	}
	byIndex := make(map[int]AssistKindResult, len(parsed.Items))
	for _, result := range parsed.Items {
		kind := normalizePresetKind(result.Kind)
		if result.Index <= 0 || kind == "" {
			continue
		}
		result.Kind = kind
		result.Reason = clip(strings.TrimSpace(result.Reason), 80)
		if result.Reason == "" {
			result.Reason = "AI 根据名称与描述判断"
		}
		byIndex[result.Index] = result
	}
	fallback := heuristicPresetKinds(items)
	results := make([]AssistKindResult, 0, len(items))
	for i, item := range items {
		if result, ok := byIndex[item.Index]; ok {
			results = append(results, result)
		} else {
			results = append(results, fallback[i])
		}
	}
	return AssistResp{Kinds: results, Model: provider.Name()}, nil
}

func normalizePresetKind(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "character", "人物", "角色":
		return "character"
	case "scene", "场景":
		return "scene"
	case "prop", "道具", "item":
		return "prop"
	default:
		return ""
	}
}

// 未配置真实模型时仍提供确定性预检，避免导入流程完全失效。
func heuristicPresetKinds(items []presetKindInput) []AssistKindResult {
	results := make([]AssistKindResult, 0, len(items))
	for _, item := range items {
		text := strings.ToLower(item.Name + " " + item.Aliases + " " + item.Description)
		characterScore := signalScore(text, []string{"这个人", "人物", "男性", "女性", "男子", "女子", "少年", "少女", "头发", "眼睛", "性格"})
		sceneScore := signalScore(text, []string{"这个场景", "场景名称", "内景", "外景", "庭院", "府邸", "山脉", "城池", "空间", "环境", "氛围", "天气"})
		propScore := signalScore(text, []string{"这个物品", "物品名称", "道具", "一柄", "一枚", "一件", "一把", "一盏", "材质", "法宝", "武器"})
		kind, reason := "character", "包含人物身份或外貌特征"
		if sceneScore > characterScore && sceneScore >= propScore {
			kind, reason = "scene", "包含地点、空间或环境特征"
		} else if propScore > characterScore && propScore > sceneScore {
			kind, reason = "prop", "包含物件、材质或用途特征"
		}
		results = append(results, AssistKindResult{Index: item.Index, Kind: kind, Reason: reason})
	}
	return results
}

func signalScore(text string, signals []string) int {
	score := 0
	for _, signal := range signals {
		if strings.Contains(text, signal) {
			score++
		}
	}
	return score
}

// extractJSON 取出文本中第一个 { 到最后一个 } 的片段(兼容模型输出的代码块包裹)。
func extractJSON(s string) string {
	start := strings.Index(s, "{")
	end := strings.LastIndex(s, "}")
	if start < 0 || end <= start {
		return ""
	}
	return s[start : end+1]
}

func mockAssistNode(prompt string) AssistResp {
	return AssistResp{
		Title: clip(prompt, 12),
		Instr: fmt.Sprintf(
			"任务目标:%s\n1. 接收上游节点的输出作为输入;\n2. 围绕任务目标处理文本,遵循本任务指令;\n3. 输出结构化结果,传递给全部下游分支。\n(内置模拟生成,配置 AI_API_KEY 后由真实模型生成)",
			prompt),
	}
}

func mockAssistPolish(base, prompt string) AssistResp {
	req := prompt
	if req == "" {
		req = "更明确、可执行、分条列出"
	}
	return AssistResp{
		Instr: fmt.Sprintf("%s\n\n[润色要求]%s\n(内置模拟:配置 AI_API_KEY 后,将由真实模型按要求改写以上指令)", base, req),
	}
}
