package publicerr

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestImageNoticeClassificationAndClosedMessages(t *testing.T) {
	data, err := os.ReadFile("testdata/image_cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Raw, Want    string
		BusinessCode int
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		if got := ImageCode(c.Raw, c.BusinessCode); got != c.Want {
			t.Errorf("%s: got %s want %s", c.Raw, got, c.Want)
		}
		if strings.Contains(ImageMessage(ImageCode(c.Raw, c.BusinessCode)), "private") {
			t.Fatal("private diagnostic leaked")
		}
	}
	if len(imageCatalog.Notices) != 36 {
		t.Fatal("missing approved cases", len(imageCatalog.Notices))
	}
	for code, notice := range imageCatalog.Notices {
		if ImageCode(notice.Message, 0) != code || ImageCode("wrapped: "+notice.Message, 0) != code {
			t.Fatal("non-idempotent notice", code)
		}
	}
}

func TestImagePendingUsesKnownPipelineStage(t *testing.T) {
	for _, c := range []struct {
		raw, phase string
		accepted   bool
		want       string
	}{
		{"timeout", "submitting", false, "submission_unknown"},
		{"HTTP 401", "generating", true, "progress_unavailable"},
		{"HTTP 403", "downloading", true, "download_failed"},
		{"timeout", "saving", true, "save_failed"},
		{"图片内容损坏或不完整", "downloading", true, "result_invalid"},
		{"图片已在服务商过期", "generating", true, "result_expired"},
		{"返回其他任务", "generating", true, "result_unknown"},
		{"服务商图片任务 fixture 失败：no usable image", "downloading", true, "download_failed"},
		{"invalid_upstream_response: no image data", "generating", true, "progress_unavailable"},
		{"服务商已生成但未返回图片，将继续获取原任务", "generating", true, "result_missing"},
	} {
		if got := ImagePendingCode(c.raw, c.phase, c.accepted); got != c.want {
			t.Errorf("%+v: %s", c, got)
		}
	}
}

func TestImageAPIErrorModerationRequiresExplicitStage(t *testing.T) {
	for _, c := range []struct{ body, want string }{
		{`{"error":{"code":"moderation_blocked","moderation_details":{"moderation_stage":"input"}}}`, "content_input"},
		{`{"error":{"code":"moderation_blocked","moderation_details":{"moderation_stage":"output"}}}`, "content_output"},
		{`{"error":{"code":"moderation_blocked","moderation_details":{"moderation_stage":"unknown"}}}`, "content"},
		{`{"error":{"code":"moderation_blocked","message":"input photo unsafe"}}`, "content"},
		{`{"error":{"code":"insufficient_quota","message":"quota exhausted"}}`, "service_quota"},
		{`{"status":"succeeded","error":{"code":"invalid_upstream_response","message":"no image data"}}`, "unknown"},
		{`<html>secret</html>`, "unknown"},
	} {
		if got := ImageAPIError([]byte(c.body)); got != c.want {
			t.Errorf("%s: %s", c.body, got)
		}
	}
}
