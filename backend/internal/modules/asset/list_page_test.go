package asset

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"net/http/httptest"
	"testing"

	"backend/internal/pkg/ctxutil"
)

func TestAssetListPagesSearchIsolationAndLegacy(t *testing.T) {
	svc := newTestService(t)
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	for i := 0; i < 85; i++ {
		if _, err := svc.Upload(ctx, "图片", []UploadFile{{RelPath: fmt.Sprintf("人物-%03d.png", i), Data: []byte{byte(i)}}}, ""); err != nil {
			t.Fatal(err)
		}
	}
	foreign := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2})
	other, err := svc.Upload(foreign, "", []UploadFile{{RelPath: "私有.png", Data: []byte("private")}}, "")
	if err != nil {
		t.Fatal(err)
	}
	read := func(query string, dest any) int {
		r := httptest.NewRequest("GET", "/api/assets?"+query, nil).WithContext(ctx)
		w := httptest.NewRecorder()
		(&handler{svc: svc}).list(w, r)
		if w.Code == 200 {
			var envelope struct {
				Data json.RawMessage `json:"data"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &envelope); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(envelope.Data, dest); err != nil {
				t.Fatal(err)
			}
		}
		return w.Code
	}
	seen := map[string]bool{}
	after := ""
	for _, count := range []int{40, 40, 5} {
		var page assetPageDTO
		if read("dir=*&limit=40&after="+after, &page) != 200 || len(page.Items) != count || page.Total != 85 {
			t.Fatalf("invalid page: %+v", page)
		}
		for _, item := range page.Items {
			if seen[item.ID] {
				t.Fatal("repeated item")
			}
			seen[item.ID] = true
		}
		after = page.Next
	}
	if after != "" || len(seen) != 85 {
		t.Fatal("incomplete pagination")
	}
	var legacy []AssetDTO
	if read("dir=*", &legacy) != 200 || len(legacy) != 85 {
		t.Fatal("legacy list changed")
	}
	var search assetPageDTO
	if read("dir=missing&q=084&limit=40", &search) != 200 || len(search.Items) != 1 {
		t.Fatal("search must cover entire library")
	}
	for _, query := range []string{"limit=0", "limit=81", "limit=oops", "limit=40&after=" + other[0].ID} {
		if read(query, &search) != 400 {
			t.Fatalf("accepted invalid pagination %s", query)
		}
	}
}

func TestAssetPickerSmallPreviewKeepsAuthorizationAndOriginal(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	svc := newTestService(t)
	original := previewTestPNG(t, 1024, 512, true)
	items, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "image.png", Data: original}}, "")
	if err != nil {
		t.Fatal(err)
	}
	w := previewRequest(svc, ctx, items[0].ID, "256", "")
	if w.Code != 200 {
		t.Fatal(w.Code)
	}
	preview, _, err := image.Decode(bytes.NewReader(w.Body.Bytes()))
	if err != nil || preview.Bounds() != image.Rect(0, 0, 256, 128) {
		t.Fatal("incorrect thumbnail geometry")
	}
	if got := previewRequest(svc, ctx, items[0].ID, "256", w.Header().Get("ETag")); got.Code != 304 {
		t.Fatal("cached preview not validated")
	}
	if got := previewRequest(svc, ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2}), items[0].ID, "256", w.Header().Get("ETag")); got.Code == 200 || got.Code == 304 {
		t.Fatal("private preview leaked")
	}
	_, raw, err := svc.File(ctx, items[0].ID)
	if err != nil || !bytes.Equal(raw, original) {
		t.Fatal("original changed")
	}
}

// ImagePreview 供参考图 AI 匹配读取缩略图：与预览接口同一权限，不改变原文件。
func TestImagePreviewForAgentKeepsOwnershipAndOriginal(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	svc := newTestService(t)
	original := previewTestPNG(t, 1024, 512, true)
	items, err := svc.Upload(ctx, "", []UploadFile{{RelPath: "image.png", Data: original}}, "")
	if err != nil {
		t.Fatal(err)
	}
	reader, ok := any(svc).(interface {
		ImagePreview(context.Context, string, int) (string, []byte, error)
	})
	if !ok {
		t.Fatal("asset service must expose ImagePreview")
	}
	mime, data, err := reader.ImagePreview(ctx, items[0].ID, 512)
	if err != nil || mime != "image/jpeg" && mime != "image/png" {
		t.Fatal(mime, err)
	}
	if preview, _, err := image.Decode(bytes.NewReader(data)); err != nil || preview.Bounds() != image.Rect(0, 0, 512, 256) {
		t.Fatal("incorrect agent thumbnail", err)
	}
	if _, _, err = reader.ImagePreview(ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 2}), items[0].ID, 512); err == nil {
		t.Fatal("another user's image preview leaked")
	}
	if _, raw, err := svc.File(ctx, items[0].ID); err != nil || !bytes.Equal(raw, original) {
		t.Fatal("original changed")
	}
}
