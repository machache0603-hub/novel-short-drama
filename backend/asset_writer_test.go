package main

import (
	"context"
	"fmt"
	"sync"
	"testing"

	"backend/internal/modules/asset"
	"backend/internal/pkg/ctxutil"
)

func TestAssetFileWriterKeepsGeneratedMediaHistory(t *testing.T) {
	mod, err := asset.New(t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 7, Role: "user"})
	writer := assetFileWriter{svc: mod.Service()}

	first, firstName, err := writer.SaveAsset(ctx, "工作流产物", "云天宗山门.png", []byte("first"))
	if err != nil {
		t.Fatal(err)
	}
	second, secondName, err := writer.SaveAsset(ctx, "工作流产物", "云天宗山门.png", []byte("second"))
	if err != nil {
		t.Fatal(err)
	}
	if first == second {
		t.Fatalf("generated assets reused the same id: %s", first)
	}
	firstAsset, firstData, err := mod.Service().File(ctx, first)
	if err != nil {
		t.Fatal(err)
	}
	secondAsset, secondData, err := mod.Service().File(ctx, second)
	if err != nil {
		t.Fatal(err)
	}
	if firstName != "云天宗山门.png" || secondName != "云天宗山门 (2).png" || firstAsset.Name != firstName || secondAsset.Name != secondName {
		t.Fatalf("saved names do not match library: %q %q", firstName, secondName)
	}
	if string(firstData) != "first" || string(secondData) != "second" {
		t.Fatalf("generated asset history was overwritten: first=%q second=%q", firstData, secondData)
	}
}

func TestGeneratedMediaConcurrentSameName(t *testing.T) {
	mod, err := asset.New(t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 7, Role: "user"})
	writer := assetFileWriter{svc: mod.Service()}
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			data := []byte(fmt.Sprint(i))
			id, name, err := writer.SaveAsset(ctx, "工作流产物", "镜头.mp4", data)
			if err != nil {
				t.Error(err)
				return
			}
			item, content, err := mod.Service().File(ctx, id)
			if err != nil || item.Name != name || string(content) != string(data) {
				t.Errorf("concurrent asset overwritten: %q %q %v", name, content, err)
			}
		}()
	}
	wg.Wait()
	items, err := mod.Service().List(ctx, "工作流产物", "", "", "")
	if err != nil || len(items) != 8 {
		t.Fatalf("lost generated assets: %d %v", len(items), err)
	}
}
