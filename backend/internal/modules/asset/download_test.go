package asset

import (
	"backend/internal/pkg/ctxutil"
	"context"
	"mime"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestAssetSaveAsPreservesBytesRangeAndStoredName(t *testing.T) {
	ctx := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	svc := newTestService(t)
	for _, name := range []string{"原图.png", "成片.mp4", "配乐.mp3", "正文.txt"} {
		t.Run(name, func(t *testing.T) {
			const data = "original asset bytes"
			items, err := svc.Upload(ctx, "", []UploadFile{{RelPath: name, Data: []byte(data)}}, "")
			if err != nil {
				t.Fatal(err)
			}
			id := items[0].ID
			for _, partial := range []bool{false, true} {
				req := httptest.NewRequest("GET", "/api/assets/"+id+"/raw?download=1&filename="+url.QueryEscape("另存版本"), nil).WithContext(ctx)
				req.SetPathValue("id", id)
				if partial {
					req.Header.Set("Range", "bytes=0-7")
				}
				rec := httptest.NewRecorder()
				(&handler{svc: svc}).raw(rec, req)
				wantStatus, wantBody := http.StatusOK, data
				if partial {
					wantStatus, wantBody = http.StatusPartialContent, data[:8]
				}
				if rec.Code != wantStatus || rec.Body.String() != wantBody {
					t.Fatalf("response %d %q", rec.Code, rec.Body.String())
				}
				kind, params, err := mime.ParseMediaType(rec.Header().Get("Content-Disposition"))
				if err != nil || kind != "attachment" || params["filename"] != downloadFilename("另存版本", name) {
					t.Fatalf("disposition=%v %v %v", kind, params, err)
				}
				if !strings.Contains(rec.Header().Get("Content-Disposition"), "filename*=utf-8''") {
					t.Fatal("missing Unicode filename")
				}
				if rec.Header().Get("Cache-Control") != "private, no-store" {
					t.Fatal("download must be private")
				}
			}
			dto, content, err := svc.File(ctx, id)
			if err != nil || dto.Name != name || string(content) != data {
				t.Fatal("save-as mutated asset")
			}
		})
	}
}

func TestAssetSaveAsStillRequiresOwnership(t *testing.T) {
	svc := newTestService(t)
	owner := ctxutil.WithCurrentUser(context.Background(), ctxutil.User{ID: 1})
	items, err := svc.Upload(owner, "", []UploadFile{{RelPath: "私有.png", Data: []byte("private")}}, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, uid := range []int64{0, 2} {
		ctx := context.Background()
		if uid != 0 {
			ctx = ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: uid})
		}
		req := httptest.NewRequest("GET", "/?download=1&filename=copy.png", nil).WithContext(ctx)
		req.SetPathValue("id", items[0].ID)
		rec := httptest.NewRecorder()
		(&handler{svc: svc}).raw(rec, req)
		if rec.Code != http.StatusUnauthorized && rec.Code != http.StatusNotFound {
			t.Fatalf("uid=%d status=%d", uid, rec.Code)
		}
		if rec.Header().Get("Content-Disposition") != "" || strings.Contains(rec.Body.String(), "private") {
			t.Fatal("private file leaked")
		}
	}
}

func TestAssetSaveAsSafeNames(t *testing.T) {
	for input, want := range map[string]string{
		"": "原图.png", "新名字": "新名字.png", "另存.PNG": "另存.png",
		"../folder/最终.png": "最终.png", `C:\folder\最终.png`: "最终.png",
		"evil.exe": "evil.exe.png", "a\r\nX-Evil: injected.png": "aX-Evil injected.png",
		"...": "原图.png", "CON": "_CON.png", "LPT1.txt": "_LPT1.txt.png",
	} {
		if got := downloadFilename(input, "原图.png"); got != want {
			t.Errorf("%q: got %q want %q", input, got, want)
		}
	}
	name := downloadFilename(strings.Repeat("图", 200)+".png", "原图.png")
	if !utf8.ValidString(name) || len(name) > 200 || !strings.HasSuffix(name, ".png") {
		t.Fatal("long name invalid")
	}
	if got := downloadFilename("copy", "file."+strings.Repeat("x", 500)); got != "copy.bin" {
		t.Fatal("unbounded extension")
	}
}
