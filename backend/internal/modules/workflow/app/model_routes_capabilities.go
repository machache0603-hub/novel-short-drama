package app

import (
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/response"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
)

// 文本分组成员在运行时的处境。
const (
	routeCandidateActive      = "active"      // 参与路由，能力计入分组交集
	routeCandidateBlocked     = "blocked"     // 连续故障已停用，恢复前运行时跳过
	routeCandidateUnavailable = "unavailable" // 服务商不存在、已停用、缺少 Key 或不含该型号，运行时跳过
	routeCandidateInvalid     = "invalid"     // 系列、协议或思考参数无效，发请求前即被拒绝
)

// routeCandidateCapability 只含服务商编号与名称、型号系列、协议和能力，不含接口地址、Key 或上游诊断。
type routeCandidateCapability struct {
	Provider      string `json:"provider"`
	ProviderName  string `json:"providerName,omitempty"`
	Priority      int    `json:"priority"`
	Status        string `json:"status"`
	Reason        string `json:"reason,omitempty"`
	Family        string `json:"family,omitempty"`
	Protocol      string `json:"protocol,omitempty"`
	Tools         bool   `json:"tools"`
	Vision        bool   `json:"vision"`
	ToolsDisabled string `json:"toolsDisabled,omitempty"` // "price"：管理员在模型价格中关闭了工具调用
}

// routeCapabilities 文本分组的有效能力。status=ready 时 tools/vision 为全部 active 候选的交集；
// 没有 active 候选时 status=unknown，tools/vision 均为 false，不默认支持。
type routeCapabilities struct {
	Status     string                     `json:"status"`
	Tools      bool                       `json:"tools"`
	Vision     bool                       `json:"vision"`
	Reason     string                     `json:"reason,omitempty"`
	Candidates []routeCandidateCapability `json:"candidates"`
}

// textRouteCapabilities 与运行时使用同一套规则：按优先级排序成员，跳过故障停用与不可用服务商（routeTarget），
// 用实际调用的系列适配与协议编码校验配置（不发网络请求），再叠加管理员的工具开关。
// 智能助手的模型能力和后台分组页都调用这里，不各自维护规则。分组启用状态由调用方决定是否列出。
func (s *service) textRouteCapabilities(g modelRoute) routeCapabilities {
	out := routeCapabilities{Status: "unknown", Candidates: []routeCandidateCapability{}}
	registry := ai.NewDefaultRegistry()
	active, tools, vision := 0, true, true
	for _, m := range sortedMembers(g) {
		name, unavailable := s.textProviderState(m.Provider, g.Model)
		c := routeCandidateCapability{Provider: m.Provider, ProviderName: name, Priority: m.Priority}
		t, ok := s.routeTarget(g, m.Provider)
		if !ok {
			c.Status, c.Reason = routeCandidateUnavailable, unavailable
			out.Candidates = append(out.Candidates, c)
			continue
		}
		ep := ai.Endpoint{Base: t.Base, Key: t.Key, Model: g.Model, Settings: t.TextSettings}
		c.Family, c.Protocol = string(ai.ResolveFamily(ep)), string(ai.ResolveProtocol(ep))
		provider, err := registry.Provider(ep)
		if err == nil {
			err = provider.Check()
		}
		if err == nil {
			caps := provider.Capabilities()
			c.Tools, c.Vision = caps.Tools, caps.Vision
			if execution := textExecutionFor(t); c.Tools && execution.SupportsTools != nil && !*execution.SupportsTools {
				c.Tools, c.ToolsDisabled = false, "price"
			}
		}
		switch {
		case m.Blocked:
			c.Status, c.Reason = routeCandidateBlocked, "连续故障已停用，恢复前不参与路由"
		case err != nil:
			c.Status, c.Reason = routeCandidateInvalid, err.Error()
		default:
			c.Status = routeCandidateActive
			active++
			tools, vision = tools && c.Tools, vision && c.Vision
		}
		out.Candidates = append(out.Candidates, c)
	}
	switch {
	case len(g.Members) == 0:
		out.Reason = "尚未添加服务商"
	case active == 0:
		out.Reason = "没有可参与路由的候选，无法确认能力"
	default:
		out.Status, out.Tools, out.Vision = "ready", tools, vision
	}
	return out
}

// textProviderState 返回服务商名称，以及它不能作为候选时的原因（与 routeTarget 的判定一致）。
func (s *service) textProviderState(id, model string) (string, string) {
	if s.textProviders == nil {
		return "", "文本服务商不可用"
	}
	s.textProviders.mu.Lock()
	defer s.textProviders.mu.Unlock()
	for _, p := range s.textProviders.managed {
		if p.ID != id {
			continue
		}
		switch {
		case !p.Enabled:
			return p.Name, "服务商已停用"
		case p.Key == "":
			return p.Name, "服务商未配置 Key"
		case !slices.Contains(p.Models, model):
			return p.Name, "服务商未提供该型号"
		}
		return p.Name, ""
	}
	return "", "服务商不存在或已删除"
}

// textRouteCapabilityMap 后台分组列表：每个文本分组的有效能力。
func (s *service) textRouteCapabilityMap(groups []modelRoute) map[string]routeCapabilities {
	out := map[string]routeCapabilities{}
	for _, g := range groups {
		if g.Kind == "text" {
			out[g.ID] = s.textRouteCapabilities(g)
		}
	}
	return out
}

// registerRouteCapabilities 编辑草稿的能力预览：只读计算，不保存、不改变故障计数，也不访问上游。
// 故障停用状态取当前已保存分组中同型号的成员，不信任请求里的状态字段。
func (m *Module) registerRouteCapabilities(mux *http.ServeMux, guard func(http.ResponseWriter, *http.Request) bool) {
	mux.HandleFunc("POST /api/admin/model-routes/capabilities", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r) {
			return
		}
		var draft struct {
			Kind    string `json:"kind"`
			Model   string `json:"model"`
			Members []struct {
				Provider string `json:"provider"`
				Priority int    `json:"priority"`
			} `json:"members"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&draft) != nil || draft.Kind != "text" || strings.TrimSpace(draft.Model) == "" || len(draft.Members) > 50 {
			http.Error(w, "Bad Request", 400)
			return
		}
		g := modelRoute{Kind: "text", Model: strings.TrimSpace(draft.Model), Enabled: true}
		saved, _ := m.svc.routes.Find("text", g.Model)
		for _, item := range draft.Members {
			member := routeMember{Provider: item.Provider, Priority: item.Priority}
			for _, current := range saved.Members {
				if current.Provider == item.Provider {
					member.Blocked, member.Failures = current.Blocked, current.Failures
				}
			}
			g.Members = append(g.Members, member)
		}
		response.OK(w, m.svc.textRouteCapabilities(g))
	})
}
