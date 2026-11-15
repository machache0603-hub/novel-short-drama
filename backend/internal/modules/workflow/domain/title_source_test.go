package domain

import "testing"

func TestTitleSourceDoesNotInvalidateIndependentDraft(t *testing.T) {
	node := NodeDTO{ID: "picture", Role: "image", Title: "图片 1", ImageCurrentID: "selected"}
	before := NodeTaskRevision(node)
	node.TitleSource = "user"
	if NodeTaskRevision(node) != before {
		t.Fatal("明确命名不能使已保存的独立任务内容版本失效")
	}
}
