package app

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"backend/internal/pkg/chat"
	"backend/internal/pkg/rating"
)

// 参考图 AI 匹配的一次性调用：报价与实际预留一致、附图随请求发送、使用记录归入智能助手、超过单次预扣不外呼。
func TestAgentGenerateQuotesBillsAndSendsImages(t *testing.T) {
	var calls atomic.Int32
	var mu sync.Mutex
	var bodies []string
	s, g := admissionRunFixture(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		bodies = append(bodies, string(body))
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"{\"matches\":[]}"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":3}}`)
	})
	ledger, mux := realRuntimeFixture(t, s, "10")
	enableUsage(t, s)
	ref := routeRetailSubject("text", g.Model)
	publishRuntimePlan(t, ledger, publishedPlan(t, ref, "retail", "text", "per_request", "0.3"))
	m := &Module{svc: s}
	req := chat.Request{System: "match", Messages: []chat.Message{{Role: "user", Content: "data"}}}
	ctx := rating.WithOperation(testWorkflowContext(), "agent-match:test")

	estimate, e := m.AgentEstimate(ctx, ref, req, 2)
	if e != nil || !estimate.Known || estimate.MaxMicros != 300000 || estimate.Personal || calls.Load() != 0 {
		t.Fatalf("报价错误或发起了请求: %+v %v calls=%d", estimate, e, calls.Load())
	}
	if state := textWalletState(t, mux); state.Balance != "10.000000" {
		t.Fatal("报价不应预留或扣费", state)
	}

	result, e := m.AgentGenerate(ctx, ref, "智能助手 · 参考图匹配", req, nil, 1000000)
	if e != nil || result.CostMicros != 300000 || result.Pending || result.Message.Content != `{"matches":[]}` || result.UsageID == "" {
		t.Fatalf("一次性调用结果错误: %+v %v", result, e)
	}
	if state := textWalletState(t, mux); state.Balance != "9.700000" {
		t.Fatal("应按已发布售价结算一次", state)
	}
	record, e := s.usage.Get(testWorkflowContext(), result.UsageID)
	if e != nil || record.Kind != "agent" || record.Title != "智能助手 · 参考图匹配" || record.Status != "succeeded" {
		t.Fatalf("使用记录应归入智能助手: %+v %v", record, e)
	}

	png := []byte("\x89PNG\r\n\x1a\nfixture")
	if _, e = m.AgentGenerate(ctx, ref, "智能助手 · 参考图匹配", req, []AgentImage{{Name: "c1", Mime: "image/png", Data: png}}, 1000000); e != nil {
		t.Fatal(e)
	}
	mu.Lock()
	last := bodies[len(bodies)-1]
	mu.Unlock()
	if !strings.Contains(last, base64.StdEncoding.EncodeToString(png)) || !bytes.Contains([]byte(last), []byte("c1")) {
		t.Fatalf("附图未随请求发送: %s", last)
	}

	before := calls.Load()
	if _, e = m.AgentGenerate(ctx, ref, "智能助手 · 参考图匹配", req, nil, 100000); !errors.Is(e, chat.ErrCostLimit) || calls.Load() != before {
		t.Fatalf("超过单次预扣上限应拒绝且不外呼: %v calls=%d/%d", e, calls.Load(), before)
	}
	if state := textWalletState(t, mux); state.Balance != "9.400000" {
		t.Fatal("被拒绝的请求不应扣费", state)
	}
	if _, e = m.AgentGenerate(ctx, ref, "x", chat.Request{Messages: []chat.Message{{Role: "user", Content: "a"}, {Role: "user", Content: "b"}}}, nil, 1000000); e == nil {
		t.Fatal("一次性调用只接受一条用户消息")
	}
	if _, e = m.AgentEstimate(ctx, "route-text:missing", req, 0); !errors.Is(e, ErrModelNotFound) {
		t.Fatal("不可见模型应拒绝", e)
	}
}
