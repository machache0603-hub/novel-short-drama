package app

import "testing"

func TestEmptyWorkflowReadsKeepNodeArray(t *testing.T) {
	s := newTestServiceWith(t, fastProvider{})
	ctx := testWorkflowContext()
	created, err := s.Create(ctx, "空画布")
	if err != nil {
		t.Fatal(err)
	}
	for _, preview := range []bool{false, true} {
		var detail WorkflowDetail
		if preview {
			detail, err = s.GetPreview(ctx, created.Workflow.ID)
		} else {
			detail, err = s.Get(ctx, created.Workflow.ID)
		}
		if err != nil {
			t.Fatal(err)
		}
		if detail.Workflow.Nodes == nil || len(detail.Workflow.Nodes) != 0 {
			t.Fatalf("preview=%v: empty nodes must serialize as [], got %#v", preview, detail.Workflow.Nodes)
		}
	}
}
