package chatcompletions

import (
	"encoding/json"
	"testing"

	"backend/internal/modules/workflow/providers/ai/contract"
	"backend/internal/pkg/chat"
)

// prompt_cache_key 只在多轮对话、OpenAI 系列且为标准接口时发送；中转站与其他系列不发送，避免未知字段被拒绝。
func TestPromptCacheKeyOnlyForOfficialOpenAIMultiTurn(t *testing.T) {
	cases := []struct {
		key     string
		family  contract.Family
		gateway contract.Gateway
		want    bool
	}{
		{"agent-fixture", contract.FamilyOpenAI, contract.GatewayStandard, true},
		{"", contract.FamilyOpenAI, contract.GatewayStandard, false},
		{"agent-fixture", contract.FamilyOpenAI, contract.GatewayNewAPI, false},
		{"agent-fixture", contract.FamilyDeepSeek, contract.GatewayStandard, false},
		{"agent-fixture", contract.FamilyGeneric, contract.GatewayStandard, false},
	}
	for _, c := range cases {
		call := &contract.Call{Endpoint: contract.Endpoint{Base: "https://api.example.com/v1", Model: "m"}, Family: c.family, Gateway: c.gateway,
			Request: chat.Request{System: "s", CacheKey: c.key, Messages: []chat.Message{{Role: "user", Content: "q"}}}}
		_, body, err := Codec{}.Encode(call)
		if err != nil {
			t.Fatal(err)
		}
		var payload map[string]any
		if err = json.Unmarshal(body, &payload); err != nil {
			t.Fatal(err)
		}
		if _, has := payload["prompt_cache_key"]; has != c.want || c.want && payload["prompt_cache_key"] != c.key {
			t.Fatal("unexpected prompt_cache_key", c, payload["prompt_cache_key"])
		}
	}
}
