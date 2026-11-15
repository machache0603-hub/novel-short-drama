package repository

import (
	"testing"

	"backend/internal/modules/workflow/domain"
)

func TestNodeDraftProtectedCommitPersistsTitleMetadataWithoutChangingRevision(t *testing.T) {
	for _, kind := range []string{"video", "image"} {
		for _, changed := range []string{"source-title", "source-titleSource", "target-title", "target-titleSource"} {
			t.Run(kind+"/"+changed, func(t *testing.T) {
				r, ctx, f := nodeTestRepository(t, 2)
				f.Workflow.Nodes[0].Role, f.Workflow.Nodes[0].Title, f.Workflow.Nodes[0].TitleSource = kind, "原目标名", "auto"
				a := domain.AttachmentDTO{AssetID: "assetA", Name: "旧.png", Kind: "img"}
				b := domain.AttachmentDTO{AssetID: "assetB", Name: "新.png", Kind: "img"}
				f.Workflow.Nodes[1] = domain.NodeDTO{ID: "source", Role: "image", Title: "原来源名", TitleSource: "auto", ImageCurrentID: "B", Attachments: []domain.AttachmentDTO{b}, ImageHistory: []domain.ImageVersionDTO{{ID: "A", Attachment: a, Source: "asset"}, {ID: "B", Attachment: b, Source: "asset"}}}
				if err := r.StoreDefinition(ctx, f); err != nil {
					t.Fatal(err)
				}
				commit := r.CommitNodeDrafts
				if kind == "image" {
					commit = r.CommitNodeImageDrafts
				}
				target, err := r.LoadNodeDraft(ctx, "wf_nodes", "target")
				if err != nil {
					t.Fatal(err)
				}
				// 首次独立提交保护目标后，下一次仅命名变化也必须保存。
				if _, err := commit(ctx, "wf_nodes", []domain.NodeDraftPatch{{Node: target.Node, BaseRevision: target.Node.TaskRevision}}, target.Edges, "target"); err != nil {
					t.Fatal(err)
				}
				target, err = r.LoadNodeDraft(ctx, "wf_nodes", "target")
				if err != nil {
					t.Fatal(err)
				}
				source, err := r.LoadNodeDraft(ctx, "wf_nodes", "source")
				if err != nil {
					t.Fatal(err)
				}
				originalTarget, originalSource := target.Node.TaskRevision, source.Node.TaskRevision
				switch changed {
				case "source-title":
					source.Node.Title = "用户改名101"
				case "source-titleSource":
					source.Node.TitleSource = "user"
				case "target-title":
					target.Node.Title = "用户改名102"
				case "target-titleSource":
					target.Node.TitleSource = "user"
				}
				patches := []domain.NodeDraftPatch{{Node: target.Node, BaseRevision: originalTarget}, {Node: source.Node, BaseRevision: originalSource}}
				got, err := commit(ctx, "wf_nodes", patches, target.Edges, "target")
				if err != nil || got.Node.Title != target.Node.Title || got.Node.TitleSource != target.Node.TitleSource || got.Nodes["source"].Title != source.Node.Title || got.Nodes["source"].TitleSource != source.Node.TitleSource {
					t.Fatal("已保护目标的命名变化被no-op吞掉", got.Node.Title, got.Node.TitleSource, got.Nodes["source"].Title, got.Nodes["source"].TitleSource, err)
				}
				if got.Node.TaskRevision != originalTarget || got.Nodes["source"].TaskRevision != originalSource || got.Nodes["source"].ImageCurrentID != "B" || got.Nodes["source"].Attachments[0].AssetID != "assetB" {
					t.Fatal("命名错误改变内容版本或当前图", got)
				}
				idx, err := r.nodeIndex(ctx, "wf_nodes")
				if err != nil {
					t.Fatal(err)
				}
				sequence := idx.sequence
				if _, err := commit(ctx, "wf_nodes", patches, target.Edges, "target"); err != nil {
					t.Fatal(err)
				}
				idx, err = r.nodeIndex(ctx, "wf_nodes")
				if err != nil || idx.sequence != sequence {
					t.Fatal("相同命名与内容仍重复落盘", idx.sequence, sequence, err)
				}
			})
		}
	}
}
