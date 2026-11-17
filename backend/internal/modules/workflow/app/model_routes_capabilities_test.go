package app

import (
	"backend/internal/modules/workflow/providers/ai"
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

// 后台分组页与智能助手使用同一份能力计算：逐个候选说明状态与原因，只对参与路由的候选取交集；
// 计算过程不访问上游，DTO 不含地址与 Key。
func TestTextRouteCapabilitiesExplainCandidatesAndMatchAgent(t *testing.T) {
	var upstreamCalls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { upstreamCalls.Add(1) }))
	t.Cleanup(upstream.Close)
	off, noTools := false, false
	provider := func(id string, settings ai.Settings) managedTextProvider {
		return managedTextProvider{ID: id, Name: "服务商-" + id, Base: upstream.URL + "/v1", Key: "secret-key-" + id, Enabled: true, Models: []string{"cap-model"}, Settings: settings}
	}
	s := newTestService(t)
	s.resolve = nil
	priced := provider("priced", ai.Settings{})
	priced.Prices = map[string]modelPrice{"cap-model": {Mode: "per_token", InputPrice: "1", OutputPrice: "2", SupportsTools: &noTools}}
	disabled := provider("disabled", ai.Settings{})
	disabled.Enabled = false
	s.textProviders = &textProviderRegistry{models: s.models, managed: []managedTextProvider{
		provider("chat", ai.Settings{}),
		provider("qa", ai.Settings{Tools: &off}),
		provider("novision", ai.Settings{Vision: &off}),
		provider("bad", ai.Settings{Family: ai.FamilyDeepSeek, Protocol: ai.ProtocolResponses}),
		disabled,
		provider("blocked", ai.Settings{}),
		priced,
	}}
	s.textProviders.syncModelsLocked()
	s.routes = &routeRegistry{Path: filepath.Join(t.TempDir(), "routes.json")}
	s.videoModels.routes = s.routes
	members := []routeMember{{Provider: "chat", Priority: 1}, {Provider: "qa", Priority: 2}, {Provider: "novision", Priority: 3}, {Provider: "bad", Priority: 4}, {Provider: "disabled", Priority: 5}, {Provider: "ghost", Priority: 6}, {Provider: "blocked", Priority: 7, Blocked: true}, {Provider: "priced", Priority: 8}}
	g, err := s.routes.Save(context.Background(), modelRoute{Kind: "text", Model: "cap-model", Name: "能力验收", Enabled: true, Threshold: 5, Members: members})
	if err != nil {
		t.Fatal(err)
	}
	// 新建分组时 Save 会清除故障状态；直接在注册表中标记 blocked 成员为故障停用，模拟运行中累计失败后的状态。
	for i := range s.routes.Groups[0].Members {
		if s.routes.Groups[0].Members[i].Provider == "blocked" {
			s.routes.Groups[0].Members[i].Blocked = true
		}
	}
	g, _ = s.routes.Find("text", "cap-model")

	caps := s.textRouteCapabilities(g)
	want := map[string]struct{ status, reason string }{
		"chat": {routeCandidateActive, ""}, "qa": {routeCandidateActive, ""}, "novision": {routeCandidateActive, ""},
		"bad": {routeCandidateInvalid, "DeepSeek"}, "disabled": {routeCandidateUnavailable, "服务商已停用"},
		"ghost": {routeCandidateUnavailable, "服务商不存在"}, "blocked": {routeCandidateBlocked, "连续故障"}, "priced": {routeCandidateActive, ""},
	}
	if len(caps.Candidates) != len(want) {
		t.Fatalf("candidates %+v", caps.Candidates)
	}
	for i, c := range caps.Candidates {
		w := want[c.Provider]
		if c.Status != w.status || !strings.Contains(c.Reason, w.reason) || c.Priority != i+1 {
			t.Fatalf("%s: %+v want %+v", c.Provider, c, w)
		}
	}
	byID := map[string]routeCandidateCapability{}
	for _, c := range caps.Candidates {
		byID[c.Provider] = c
	}
	if byID["qa"].Tools || !byID["qa"].Vision || byID["novision"].Vision || !byID["chat"].Tools {
		t.Fatalf("per-candidate capabilities %+v", byID)
	}
	if byID["priced"].Tools || byID["priced"].ToolsDisabled != "price" {
		t.Fatalf("管理员价格开关应关闭工具：%+v", byID["priced"])
	}
	if caps.Status != "ready" || caps.Tools || caps.Vision {
		t.Fatalf("分组交集：%+v", caps)
	}
	raw, _ := json.Marshal(caps)
	if bytes.Contains(raw, []byte("secret-key")) || bytes.Contains(raw, []byte(upstream.URL)) {
		t.Fatalf("DTO 泄露地址或 Key：%s", raw)
	}

	// 智能助手取同一结果。
	models, err := (&Module{svc: s}).AgentModels(testWorkflowContext())
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, m := range models {
		if m.Ref == "route-text:cap-model" {
			found = true
			if m.Capabilities.Tools != caps.Tools || m.Capabilities.Vision != caps.Vision {
				t.Fatalf("agent %+v page %+v", m.Capabilities, caps)
			}
		}
	}
	if !found {
		t.Fatal("route not listed for agent")
	}

	// 只剩配置无效与故障停用的候选：能力未知，不默认支持；智能助手同样按仅问答、无图片处理。
	saved := s.routes.Groups[0].Members
	s.routes.Groups[0].Members = []routeMember{{Provider: "bad", Priority: 1}, {Provider: "blocked", Priority: 2, Blocked: true}}
	g, _ = s.routes.Find("text", "cap-model")
	if c := s.textRouteCapabilities(g); c.Status != "unknown" || c.Tools || c.Vision || c.Reason == "" {
		t.Fatalf("no usable candidate %+v", c)
	}
	models, _ = (&Module{svc: s}).AgentModels(testWorkflowContext())
	for _, m := range models {
		if m.Ref == "route-text:cap-model" && (m.Capabilities.Tools || m.Capabilities.Vision) {
			t.Fatalf("没有可用候选时不得默认支持：%+v", m.Capabilities)
		}
	}
	if c := s.textRouteCapabilities(modelRoute{Kind: "text", Model: "cap-model"}); c.Status != "unknown" || c.Reason != "尚未添加服务商" {
		t.Fatalf("empty group %+v", c)
	}

	// 草稿预览：只读计算，故障状态取已保存分组，不改注册表，也不访问上游。
	s.routes.Groups[0].Members = saved
	before, _ := s.routes.Find("text", "cap-model")
	mux := http.NewServeMux()
	(&Module{svc: s}).registerRouteCapabilities(mux, func(http.ResponseWriter, *http.Request) bool { return true })
	body := `{"kind":"text","model":"cap-model","members":[{"provider":"chat","priority":1},{"provider":"novision","priority":2},{"provider":"blocked","priority":3,"blocked":false}]}`
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("POST", "/api/admin/model-routes/capabilities", strings.NewReader(body)))
	var resp struct {
		Data routeCapabilities `json:"data"`
	}
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &resp) != nil {
		t.Fatal(rec.Code, rec.Body.String())
	}
	if resp.Data.Status != "ready" || !resp.Data.Tools || resp.Data.Vision || resp.Data.Candidates[2].Status != routeCandidateBlocked {
		t.Fatalf("draft preview %+v", resp.Data)
	}
	after, _ := s.routes.Find("text", "cap-model")
	if after.Revision != before.Revision || len(after.Members) != len(before.Members) {
		t.Fatal("预览不得修改分组")
	}
	for _, bad := range []string{`{"kind":"image","model":"x","members":[]}`, `{"kind":"text","model":" ","members":[]}`, `not json`} {
		rec = httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest("POST", "/api/admin/model-routes/capabilities", strings.NewReader(bad)))
		if rec.Code != 400 {
			t.Fatalf("%s accepted: %d", bad, rec.Code)
		}
	}
	if upstreamCalls.Load() != 0 {
		t.Fatalf("能力计算访问了上游 %d 次", upstreamCalls.Load())
	}
}
