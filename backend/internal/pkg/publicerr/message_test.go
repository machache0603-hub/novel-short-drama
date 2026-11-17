package publicerr

import (
	"encoding/json"
	"os"
	"testing"
)

func TestGenerationMessages(t *testing.T) {
	data, err := os.ReadFile("testdata/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct{ Raw, Want string }
	if err = json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, tc := range cases {
		if got := Generation(tc.Raw); got != tc.Want {
			t.Errorf("%q: got %q, want %q", tc.Raw, got, tc.Want)
		}
		if Generation(tc.Want) != tc.Want {
			t.Errorf("not idempotent: %q", tc.Want)
		}
	}
}

func TestAPIBusinessErrors(t *testing.T) {
	for _, code := range []int{60016, 60019, 60020, 60024, 60027} {
		if API(code, "provider/private-url/secret") == "provider/private-url/secret" {
			t.Fatal("configuration detail leaked", code)
		}
	}
	for _, code := range []int{10001, 20001, 60002, 140002} {
		if API(code, "本站本地校验") != "本站本地校验" {
			t.Fatal("local business error lost", code)
		}
	}
}

// 通用文案的唯一来源是 site_messages.json（前端直接导入）；Go 常量必须与之一致，
// 且“内容检查”与图片目录的 content.message 为同一句。
func TestSiteMessagesMatchSharedCatalog(t *testing.T) {
	data, err := os.ReadFile("site_messages.json")
	if err != nil {
		t.Fatal(err)
	}
	var catalog struct {
		Messages map[string]string `json:"messages"`
		Wallet   map[string]string `json:"wallet"`
	}
	if err = json.Unmarshal(data, &catalog); err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"unavailable": Unavailable, "parameters": Parameters, "model": Model, "uncertain": Uncertain, "busy": Busy, "timeout": Timeout, "content": Content, "stopped": Stopped, "failed": Failed}
	if len(catalog.Messages) != len(want) {
		t.Fatalf("site_messages.json 有 %d 条，Go 常量 %d 条", len(catalog.Messages), len(want))
	}
	for key, value := range want {
		if catalog.Messages[key] != value {
			t.Errorf("%s: json %q, go %q", key, catalog.Messages[key], value)
		}
	}
	if Content != imageCatalog.Notices["content"].Message {
		t.Fatalf("通用与图片的内容检查文案不一致：%q / %q", Content, imageCatalog.Notices["content"].Message)
	}
	if len(catalog.Wallet) != 2 {
		t.Fatal("钱包文案应为 2 条")
	}
	for _, value := range catalog.Wallet {
		if Generation(value) != value {
			t.Errorf("钱包文案应原样保留：%q", value)
		}
	}
}
