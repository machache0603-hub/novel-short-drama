package agent

import (
	"slices"
	"testing"
)

func TestCanvasReadSkillScopeAndSchema(t *testing.T) {
	s, _, ctx, _ := fixture(t)
	catalog, err := s.Catalog(ctx, "storyboard-flow", "ask")
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(catalog.Skills, func(skill SkillDTO) bool { return skill.ID == "canvas-read" }) {
		t.Fatal(catalog)
	}
	for _, tool := range catalog.Tools {
		if tool.Risk != "read" || tool.Confirm != "never" {
			t.Fatal("unsafe ask tool", tool)
		}
	}
	other, err := s.Catalog(ctx, "assets", "ask")
	if err != nil || len(other.Tools) != 0 {
		t.Fatal("page scope", other, err)
	}
}
