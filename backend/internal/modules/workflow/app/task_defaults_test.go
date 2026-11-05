package app

import (
	"backend/internal/modules/workflow/domain"
	"backend/internal/modules/workflow/repository"
	"backend/internal/pkg/ctxutil"
	"context"
	"errors"
	"strings"
	"testing"
)

func TestTaskDefaultsAccountAndReadOnly(t *testing.T) {
	s := newTestService(t)
	s.taskDefaults = repository.NewTaskDefaultsStore(t.TempDir(), nil)
	ctx := testWorkflowContext()
	doc := domain.TaskDefaultsDTO{Items: map[string]domain.TaskDefaultDTO{"work": {Enabled: true, Prompt: "正文"}}}
	if _, err := s.SaveTaskDefaults(context.Background(), doc); !errors.Is(err, ErrUnauthorized) {
		t.Fatal(err)
	}
	if _, err := s.SaveTaskDefaults(ctxutil.WithReadOnly(ctx, true), doc); err == nil {
		t.Fatal("read-only mutation accepted")
	}
	if _, err := s.SaveTaskDefaults(ctx, doc); err != nil {
		t.Fatal(err)
	}
	other, err := s.TaskDefaults(ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 2}))
	if err != nil || len(other.Items) != 0 {
		t.Fatal(other, err)
	}
}

func TestTaskDefaultsValidateAllowedCreationFields(t *testing.T) {
	for _, kind := range []string{"work", "universal", "image", "video", "input", "output"} {
		if err := validateTaskDefaults(domain.TaskDefaultsDTO{Items: map[string]domain.TaskDefaultDTO{kind: {Enabled: true, Prompt: "\n正文 🌙\n"}}}); err != nil {
			t.Fatal(kind, err)
		}
	}
	for _, item := range []domain.TaskDefaultDTO{
		{Prompt: strings.Repeat("字", 50001)},
		{Prompt: "x", Model: "a\nb"},
		{Image: &domain.ImageTaskDefaultsDTO{Resolution: "4K"}},
		{Model: "x", Video: &domain.VideoTaskDefaultsDTO{DurationSec: -1}},
	} {
		if validateTaskDefaults(domain.TaskDefaultsDTO{Items: map[string]domain.TaskDefaultDTO{"image": item}}) == nil {
			t.Fatal("invalid template accepted", item.Model)
		}
	}
	if validateTaskDefaults(domain.TaskDefaultsDTO{Items: map[string]domain.TaskDefaultDTO{"unknown": {}}}) == nil {
		t.Fatal("unknown role")
	}
}

func TestTaskDefaultsImagePresets(t *testing.T) {
	valid := domain.ImageTaskPresetDTO{ID: "portrait-1", Name: "角色三视图", Prompt: " 正面\n侧面 🌙 ", Model: "image:test", Image: &domain.ImageTaskDefaultsDTO{AspectRatio: "16:9", Resolution: "4K"}}
	doc := func(presets []domain.ImageTaskPresetDTO) domain.TaskDefaultsDTO {
		return domain.TaskDefaultsDTO{Items: map[string]domain.TaskDefaultDTO{"image": {ImagePresets: presets}}}
	}
	if err := validateTaskDefaults(doc([]domain.ImageTaskPresetDTO{valid})); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name   string
		change func(*domain.ImageTaskPresetDTO)
	}{
		{"空分类名", func(p *domain.ImageTaskPresetDTO) { p.Name = "  " }},
		{"分类名换行", func(p *domain.ImageTaskPresetDTO) { p.Name = "角色\n" }},
		{"分类名过长", func(p *domain.ImageTaskPresetDTO) { p.Name = strings.Repeat("字", 51) }},
		{"无效标识", func(p *domain.ImageTaskPresetDTO) { p.ID = "../../image" }},
		{"提示词超限", func(p *domain.ImageTaskPresetDTO) { p.Prompt = strings.Repeat("字", 50001) }},
		{"无模型参数", func(p *domain.ImageTaskPresetDTO) { p.Model = "" }},
		{"无效质量", func(p *domain.ImageTaskPresetDTO) { p.Image = &domain.ImageTaskDefaultsDTO{Quality: "invalid"} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			next := valid
			tc.change(&next)
			if validateTaskDefaults(doc([]domain.ImageTaskPresetDTO{next})) == nil {
				t.Fatal("invalid preset accepted")
			}
		})
	}
	duplicate := valid
	duplicate.ID = "second"
	duplicate.Name = " 角色三视图 "
	if validateTaskDefaults(doc([]domain.ImageTaskPresetDTO{valid, duplicate})) == nil {
		t.Fatal("duplicate name accepted")
	}
	duplicate.Name = "场景"
	duplicate.ID = valid.ID
	if validateTaskDefaults(doc([]domain.ImageTaskPresetDTO{valid, duplicate})) == nil {
		t.Fatal("duplicate ID accepted")
	}
	wrongRole := domain.TaskDefaultsDTO{Items: map[string]domain.TaskDefaultDTO{"video": {ImagePresets: []domain.ImageTaskPresetDTO{valid}}}}
	if validateTaskDefaults(wrongRole) == nil {
		t.Fatal("non-image presets accepted")
	}
	if validateTaskDefaults(doc(make([]domain.ImageTaskPresetDTO, 21))) == nil {
		t.Fatal("preset limit ignored")
	}
}
