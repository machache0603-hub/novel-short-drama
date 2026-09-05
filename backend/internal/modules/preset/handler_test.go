package preset

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPromptDecodeAllowsLargeMainBody(t *testing.T) {
	body := strings.Repeat("长", 700_000) // UTF-8 约 2.1MB，明显超过普通 JSON 的 1MB 上限
	raw := `{"title":"长提示词","body":"` + body + `"}`

	var promptReq PromptReq
	if ok := (&handler{}).decodePrompt(
		httptest.NewRecorder(),
		httptest.NewRequest("POST", "/api/presets/prompts", strings.NewReader(raw)),
		&promptReq,
	); !ok || promptReq.Body != body {
		t.Fatal("主提示词应使用独立的大文本传输上限并完整解码")
	}

	characterRaw := `{"name":"长人物","description":"` + body + `"}`
	var characterReq CharacterReq
	if ok := (&handler{}).decodeCharacter(
		httptest.NewRecorder(),
		httptest.NewRequest("POST", "/api/presets/characters", strings.NewReader(characterRaw)),
		&characterReq,
	); !ok || characterReq.Description != body {
		t.Fatal("人物描述应使用独立的大文本传输上限并完整解码")
	}

	var ordinaryReq PositionReq
	if ok := (&handler{}).decode(
		httptest.NewRecorder(),
		httptest.NewRequest("PUT", "/api/presets/characters/1/position", strings.NewReader(raw)),
		&ordinaryReq,
	); ok {
		t.Fatal("普通锦囊请求仍应受 1MB 请求体保护")
	}
}
