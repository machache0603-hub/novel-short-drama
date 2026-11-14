package publicresponse

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/pkg/errs"
	"backend/internal/pkg/publicerr"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestImageResponseKeepsTypeWithoutDiagnosticsOrStateMutation(t *testing.T) {
	raw := "HTTP 403 moderation_blocked https://private.example sk-private"
	n := domain.NodeDTO{Role: "image", ImageGeneration: &domain.ImageGenerationDTO{ID: "original", Status: "failed", Error: raw}}
	out := node(n)
	if out.ImageGeneration.ErrorCode != "content" || out.ImageGeneration.Error != publicerr.ImageMessage("content") {
		t.Fatal(out.ImageGeneration)
	}
	if n.ImageGeneration.Error != raw || out.ImageGeneration.Status != n.ImageGeneration.Status || out.ImageGeneration.ID != "original" {
		t.Fatal("private state changed")
	}
	if again := node(out); again.ImageGeneration.ErrorCode != "content" {
		t.Fatal("projection not idempotent")
	}
	w := httptest.NewRecorder()
	ImageError(w, errs.InvalidParam(60024, "图片生成配置不合法：参考图最多 14 张 https://private.example"))
	var body struct {
		Code    int
		Message string
		Data    struct{ ErrorCode string }
	}
	_ = json.Unmarshal(w.Body.Bytes(), &body)
	if w.Code != 400 || body.Code != 60024 || body.Data.ErrorCode != "reference_count" || strings.Contains(w.Body.String(), "private.example") {
		t.Fatal(w.Code, w.Body.String())
	}
	n.ImageGeneration = &domain.ImageGenerationDTO{ID: "same", Status: "running", Phase: "downloading", Progress: 80, Notice: publicerr.ImageMessage("download_failed")}
	out = node(n)
	if out.ImageGeneration.Status != "running" || out.ImageGeneration.NoticeCode != "download_failed" || out.ImageGeneration.Progress != 80 {
		t.Fatal("notice changed execution", out.ImageGeneration)
	}
}

func TestNoImageFailureProjectionPreservesPrivateDiagnostic(t *testing.T) {
	raw := "服务商图片任务 imgtask_fixture 失败：invalid_upstream_response: upstream returned no usable image data"
	n := domain.NodeDTO{Role: "image", ImageGeneration: &domain.ImageGenerationDTO{ID: "original", Status: "failed", Error: raw}}
	out := node(n)
	if out.ImageGeneration.ErrorCode != "result_no_image" || out.ImageGeneration.Error != publicerr.ImageMessage("result_no_image") {
		t.Fatal(out.ImageGeneration)
	}
	if n.ImageGeneration.Error != raw || out.ImageGeneration.ID != "original" || out.ImageGeneration.Status != "failed" {
		t.Fatal("private task changed")
	}
	if again := node(out); again.ImageGeneration.ErrorCode != "result_no_image" {
		t.Fatal("projection not idempotent")
	}
}

func TestImageReferenceDynamicLimitsStayClosedAndDoNotRewriteStoredErrors(t *testing.T) {
	for _, raw := range []string{"单张参考图须小于 30MB", "参考图合计须小于 120MB", "参考图最多 32 张", "图片请求超过 72MB，请减少参考图或缩短提示词后重试"} {
		n := domain.NodeDTO{Role: "image", ImageGeneration: &domain.ImageGenerationDTO{ID: "original", Status: "failed", Error: raw}}
		if out := node(n); out.ImageGeneration.Error != raw || n.ImageGeneration.Error != raw {
			t.Fatal(out.ImageGeneration)
		}
		w := httptest.NewRecorder()
		ImageError(w, errs.InvalidParam(60024, "图片生成配置不合法："+raw))
		var body struct{ Message string }
		_ = json.Unmarshal(w.Body.Bytes(), &body)
		if body.Message != raw {
			t.Fatal(w.Body.String())
		}
		for _, bad := range []string{raw + " https://private.example/key", raw + "<script>", "private-provider " + raw} {
			if got := publicerr.ImagePublicMessage(bad, "reference_size"); got == bad || strings.Contains(got, "private") {
				t.Fatal(got)
			}
		}
	}
}
