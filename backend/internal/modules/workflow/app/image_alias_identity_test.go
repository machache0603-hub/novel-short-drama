package app

import "testing"

func TestVideoImageAliasDoesNotChooseLastOrReplaceExplicitCurrent(t *testing.T) {
	makeSource := func(id, asset string) NodeDTO {
		return NodeDTO{ID: id, Role: "image", Attachments: []AttachmentDTO{{AssetID: asset, Kind: "img"}}, ImageHistory: []ImageVersionDTO{{ID: "old-" + id, Attachment: AttachmentDTO{AssetID: "shared", Kind: "img"}}}}
	}
	nodes := map[string]NodeDTO{"a": makeSource("a", "current-a"), "b": makeSource("b", "current-b")}
	if aliases := followImageAssets(NodeDTO{}, []string{"a", "b"}, nodes); aliases["shared"] != "" {
		t.Fatalf("歧义旧资产不能取最后一张: %#v", aliases)
	}
	nodes["a"] = makeSource("a", "shared")
	if aliases := followImageAssets(NodeDTO{}, []string{"a", "b"}, nodes); aliases["shared"] != "" {
		t.Fatalf("本次实际采用资产不能被其他节点的历史别名替换: %#v", aliases)
	}
	delete(nodes, "a")
	if aliases := followImageAssets(NodeDTO{}, []string{"b"}, nodes); aliases["shared"] != "current-b" {
		t.Fatalf("唯一旧别名仍兼容跟随: %#v", aliases)
	}
	if aliases := followImageAssets(NodeDTO{Attachments: []AttachmentDTO{{AssetID: "shared"}}}, []string{"b"}, nodes); aliases["shared"] != "" {
		t.Fatalf("显式固定素材保持原身份: %#v", aliases)
	}
}
