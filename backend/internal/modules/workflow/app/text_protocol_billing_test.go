package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/providers/ai"
	"backend/internal/pkg/chat"
	"backend/internal/pkg/ctxutil"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
)

// 网站模型经 Anthropic Messages 协议调用：缓存写入与读取的输入 Token 计入输入用量后结算。
// 修复前流式解析只读 input_tokens，缓存部分（本例 60 个）不计费，少收 60 微元。
func TestMessagesProtocolBillsCachedInputTokens(t *testing.T) {
	var calls atomic.Int32
	var request map[string]json.RawMessage
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &request)
		if r.URL.Path != "/v1/messages" || r.Header.Get("x-api-key") != "fixture-key" {
			t.Error("protocol from configuration", r.URL.Path)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for _, e := range []string{
			`{"type":"message_start","message":{"usage":{"input_tokens":100,"cache_creation_input_tokens":10,"cache_read_input_tokens":50,"output_tokens":1}}}`,
			`{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`,
			`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"答"}}`,
			`{"type":"content_block_stop","index":0}`,
			`{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":30}}`,
			`{"type":"message_stop"}`,
		} {
			fmt.Fprintf(w, "data: %s\n\n", e)
		}
	})
	s.textProviders.managed[0].Settings = ai.Settings{Family: ai.FamilyAnthropic, Protocol: ai.ProtocolMessages}
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2", MaxOutputTokens: 64}}
	s.textProviders.syncModelsLocked()
	_, mux := textWallet(t, s, "10")
	enableUsage(t, s)
	result, err := (&Module{svc: s}).AgentStream(testWorkflowContext(), "route-text:"+g.Model, chat.Request{System: "s", Messages: []chat.Message{{Role: "user", Content: "q"}}}, 1000000, func(chat.Event) {})
	if err != nil || calls.Load() != 1 {
		t.Fatal(err, calls.Load())
	}
	if string(request["max_tokens"]) != "64" {
		t.Fatal("quote and request must share the output limit", string(request["max_tokens"]))
	}
	// 输入 100+10+50=160，输出 30：160×1 + 30×2 = 220 微元。
	state := textWalletState(t, mux)
	if state.Balance != "9.999780" || result.CostMicros != 220 || result.Pending {
		t.Fatalf("balance %s cost %d pending %v", state.Balance, result.CostMicros, result.Pending)
	}
}

// 同一服务商地址下，型号覆盖决定协议：OpenAI 型号走 Responses，Claude 型号经中转走 Chat Completions；
// 能力由系列与协议给出（Astra 在 Chat 下不开放工具）。
func TestModelSettingsChooseProtocolPerModel(t *testing.T) {
	paths := []string{}
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.URL.Path)
		if strings.HasSuffix(r.URL.Path, "/responses") {
			w.Header().Set("Content-Type", "text/event-stream")
			fmt.Fprint(w, `data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}],"usage":{"input_tokens":2,"output_tokens":3,"total_tokens":5}}}`+"\n\n")
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":3}}\n\ndata: [DONE]\n\n")
	})
	p := &s.textProviders.managed[0]
	p.Settings = ai.Settings{Gateway: ai.GatewayNewAPI, Protocol: ai.ProtocolChatCompletions}
	p.ModelSettings = map[string]ai.Settings{g.Model: {Family: ai.FamilyOpenAI, Protocol: ai.ProtocolResponses}}
	p.Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2", MaxOutputTokens: 64}}
	s.textProviders.syncModelsLocked()
	textWallet(t, s, "10")
	if _, err := (&Module{svc: s}).AgentStream(testWorkflowContext(), "route-text:"+g.Model, chat.Request{Messages: []chat.Message{{Role: "user", Content: "q"}}}, 1000000, func(chat.Event) {}); err != nil {
		t.Fatal(err)
	}
	if len(paths) != 1 || paths[0] != "/v1/responses" {
		t.Fatal(paths)
	}
	view := textProviderDTO(*p)
	if view.Effective[g.Model].Protocol != ai.ProtocolResponses || view.Effective["replacement-model"].Protocol != ai.ProtocolChatCompletions {
		t.Fatal(view.Effective)
	}
	p.ModelSettings[g.Model] = ai.Settings{Family: ai.FamilyOpenAI}
	if models, _ := (&Module{svc: s}).AgentModels(testWorkflowContext()); len(models) == 0 {
		t.Fatal("no models")
	}
	if err := validateTextSettings(managedTextProvider{Models: []string{"a"}, ModelSettings: map[string]ai.Settings{"b": {}}}); err == nil {
		t.Fatal("settings for unknown model accepted")
	}
	if err := validateTextSettings(managedTextProvider{Models: []string{"a"}, Settings: ai.Settings{Protocol: "soap"}}); err == nil {
		t.Fatal("unknown protocol accepted")
	}
}

// 关联与对账依据：智能助手调用的使用记录带上对话、助手消息与第几次调用；回执保存实际协议与缓存明细；
// 钱包扣费编号为 "text_" + 使用记录编号；本人以外读不到记录；按记录价格快照重算的金额与结算一致。
func TestAgentUsageLinksThreadAndKeepsReconciliationBasis(t *testing.T) {
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		for _, e := range []string{
			`{"type":"message_start","message":{"usage":{"input_tokens":100,"cache_creation_input_tokens":10,"cache_read_input_tokens":50,"output_tokens":1}}}`,
			`{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}`,
			`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"答"}}`,
			`{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":30}}`,
			`{"type":"message_stop"}`,
		} {
			fmt.Fprintf(w, "data: %s\n\n", e)
		}
	})
	s.textProviders.managed[0].Settings = ai.Settings{Family: ai.FamilyAnthropic, Protocol: ai.ProtocolMessages}
	s.textProviders.managed[0].Prices = map[string]modelPrice{g.Model: {Mode: "per_token", InputPrice: "1", OutputPrice: "2", MaxOutputTokens: 64}}
	s.textProviders.syncModelsLocked()
	w, _ := textWallet(t, s, "10")
	enableUsage(t, s)
	m := &Module{svc: s}
	ctx := chat.WithTrace(testWorkflowContext(), chat.Trace{ThreadID: "thread-1", MessageID: "msg-1", Round: 2})
	result, err := m.AgentStream(ctx, "route-text:"+g.Model, chat.Request{Messages: []chat.Message{{Role: "user", Content: "q"}}}, 1000000, func(chat.Event) {})
	if err != nil || result.UsageID == "" {
		t.Fatal(err, result.UsageID)
	}
	record, err := s.usage.Get(context.Background(), result.UsageID)
	if err != nil {
		t.Fatal(err)
	}
	if record.Agent == nil || record.Agent.ThreadID != "thread-1" || record.Agent.MessageID != "msg-1" || record.Agent.Round != 2 {
		t.Fatalf("agent link %+v", record.Agent)
	}
	u := record.Usage
	if u == nil || u.Protocol != "messages" || u.CacheCreationTokens == nil || *u.CacheCreationTokens != 10 || u.CacheReadTokens == nil || *u.CacheReadTokens != 50 || *u.InputTokens != 160 {
		t.Fatalf("usage receipt %+v", u)
	}
	charges, err := w.ChargeStates(context.Background(), 1, []string{"text_" + result.UsageID})
	if err != nil {
		t.Fatal(err)
	}
	charge, ok := charges["text_"+result.UsageID]
	if !ok || charge.Status != "settled" || charge.Usage.ActualCost != "0.000220" || charge.Usage.Protocol != "messages" || charge.Usage.CacheReadTokens == nil {
		t.Fatalf("wallet charge %+v", charge)
	}
	snaps, err := m.UsageSnapshots(testWorkflowContext(), []string{result.UsageID, "missing"})
	if err != nil {
		t.Fatal(err)
	}
	if snap, ok := snaps[result.UsageID]; !ok || snap.RecomputedCost != "0.000220" || snap.Agent == nil || snap.Usage.TaskID != "" || len(snaps) != 1 {
		t.Fatalf("snapshots %+v", snaps)
	}
	other := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2, Role: "user"})
	if snaps, err = m.UsageSnapshots(other, []string{result.UsageID}); err != nil || len(snaps) != 0 {
		t.Fatalf("other user must not read the record: %v %v", snaps, err)
	}
	// 管理员可在使用记录中按对话编号或扣费编号检索。
	for _, q := range []string{"thread-1", "text_" + result.UsageID} {
		page, err := s.usage.List(context.Background(), domain.UsageFilter{Query: q, Page: 1, PageSize: 20})
		if err != nil || page.Total != 1 {
			t.Fatalf("search %s: %+v %v", q, page.Total, err)
		}
	}
}
