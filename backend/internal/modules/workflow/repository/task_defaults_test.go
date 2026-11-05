package repository

import (
	"backend/internal/modules/workflow/domain"
	"context"
	"errors"
	"reflect"
	"sync"
	"testing"
)

func exerciseTaskDefaultsStore(t *testing.T, store *TaskDefaultsStore) {
	t.Helper()
	ctx := context.Background()
	empty, err := store.Get(ctx, 1)
	if err != nil || empty.Revision != 0 || len(empty.Items) != 0 {
		t.Fatal(empty, err)
	}
	empty.Items["image"] = domain.TaskDefaultDTO{Enabled: true, Prompt: "  第一行\n第二行 🌙  ", Model: "route-image:test", Image: &domain.ImageTaskDefaultsDTO{AspectRatio: "16:9", Resolution: "4K", Quality: "high"}}
	item := empty.Items["image"]
	item.ImagePresets = []domain.ImageTaskPresetDTO{{ID: "portrait", Name: "角色三视图", Prompt: "  人物\n侧面 🌙  "}, {ID: "scene", Name: "场景", Model: "image:scene", Image: &domain.ImageTaskDefaultsDTO{Resolution: "2K"}}}
	empty.Items["image"] = item
	first, err := store.Save(ctx, 1, empty)
	if err != nil || first.Revision != 1 {
		t.Fatal(first, err)
	}
	other, err := store.Get(ctx, 2)
	if err != nil || other.Revision != 0 || len(other.Items) != 0 {
		t.Fatal("owner isolation", other, err)
	}
	if _, err = store.Save(ctx, 1, empty); !errors.Is(err, domain.ErrTaskDefaultsConflict) {
		t.Fatal("stale write accepted", err)
	}
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); _, e := store.Save(ctx, 1, first); results <- e }()
	}
	wg.Wait()
	close(results)
	ok, conflict := 0, 0
	for e := range results {
		if e == nil {
			ok++
		} else if errors.Is(e, domain.ErrTaskDefaultsConflict) {
			conflict++
		} else {
			t.Fatal(e)
		}
	}
	if ok != 1 || conflict != 1 {
		t.Fatal("concurrent edits overwrote each other", ok, conflict)
	}
	got, err := store.Get(ctx, 1)
	if err != nil || got.Revision != 2 || got.Items["image"].Prompt != empty.Items["image"].Prompt || got.Items["image"].Image.Resolution != "4K" {
		t.Fatal(got, err)
	}
	if !reflect.DeepEqual(got.Items["image"].ImagePresets, empty.Items["image"].ImagePresets) {
		t.Fatal("image presets were not persisted")
	}
	got.Items = map[string]domain.TaskDefaultDTO{}
	if _, err = store.Save(ctx, 1, got); err != nil {
		t.Fatal(err)
	}
	if _, err = store.Get(ctx, 0); !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatal("invalid owner accepted")
	}
}

func TestTaskDefaultsFileIsolationAndRevision(t *testing.T) {
	root := t.TempDir()
	store := NewTaskDefaultsStore(root, nil)
	exerciseTaskDefaultsStore(t, store)
	reloaded := NewTaskDefaultsStore(root, nil)
	got, err := reloaded.Get(context.Background(), 1)
	if err != nil || got.Revision != 3 || len(got.Items) != 0 {
		t.Fatal("reload/reset", got, err)
	}
}

func TestTaskDefaultsPromptCharactersSurviveReload(t *testing.T) {
	root := t.TempDir()
	prompt := "\n\n  镜头1\r\n\r\n第一行\t缩进\n<&> \"引号\" '单引号' 🌙 😀\n\\n \\t \\路径 ${原文} {{图片:node:人物.png}}\n特殊空格：\u00a0\u3000结束  \n\n"
	next := domain.TaskDefaultsDTO{Items: map[string]domain.TaskDefaultDTO{}}
	for _, role := range []string{"image", "video", "work", "universal", "input", "output"} {
		next.Items[role] = domain.TaskDefaultDTO{Enabled: true, Prompt: prompt}
	}
	image := next.Items["image"]
	image.ImagePresets = []domain.ImageTaskPresetDTO{{ID: "format", Name: "换行预设", Prompt: prompt}}
	next.Items["image"] = image
	saved, err := NewTaskDefaultsStore(root, nil).Save(context.Background(), 7, next)
	if err != nil {
		t.Fatal(err)
	}
	reloaded, err := NewTaskDefaultsStore(root, nil).Get(context.Background(), 7)
	if err != nil || !reflect.DeepEqual(reloaded, saved) {
		t.Fatal("prompt changed after file reload", err)
	}
	for role, item := range reloaded.Items {
		if item.Prompt != prompt {
			t.Fatalf("%s prompt characters were rewritten", role)
		}
	}
	if reloaded.Items["image"].ImagePresets[0].Prompt != prompt {
		t.Fatal("preset prompt characters were rewritten")
	}
}
