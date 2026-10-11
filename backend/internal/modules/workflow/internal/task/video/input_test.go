package video

import (
	"strings"
	"testing"
)

func TestResolveInput(t *testing.T) {
	upstream := "  上游原文\n\n结尾\n"
	if got := ResolveInput(upstream, nil); got != upstream {
		t.Fatalf("未编辑时未跟随上游: %q", got)
	}
	for _, edit := range []string{"", "  \n", "当前视频的修改", strings.Repeat("长视频提示词\n", 2000) + "完整结尾"} {
		if got := ResolveInput(upstream, &edit); got != edit {
			t.Fatal("本块修改被截断或回落上游")
		}
		if upstream != "  上游原文\n\n结尾\n" {
			t.Fatal("修改了上游正文")
		}
	}
}
