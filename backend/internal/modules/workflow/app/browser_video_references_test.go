package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"backend/internal/pkg/errs"
)

type browserLargeImages struct {
	data []byte
	size int
}

func (r browserLargeImages) ReadAsset(context.Context, string) (AssetFile, error) {
	return AssetFile{Name: "reference.png", Mime: "image/png", Data: r.data[:r.size]}, nil
}

func TestBrowserLargeReferencesAreIndependentOfLegacyLimits(t *testing.T) {
	buffer := make([]byte, 31<<20)
	copy(buffer, videoReferenceImageFixture(t, "png"))
	for _, tc := range []struct {
		name, model string
		count, size int
		want        string
	}{
		{"ten-megabyte", "browser:one:seedance-2.0-fast", 1, 10 << 20, ""},
		{"nine-large-images", "browser:one:seedance-2.0", 9, 20 << 20, ""},
		{"at-single-limit", "browser:one:seedance-2.0", 1, 30 << 20, ""},
		{"over-single-limit", "browser:one:seedance-2.0", 1, 31 << 20, "第 1 张参考图"},
		{"empty", "browser:one:seedance-2.0", 1, 0, "为空文件"},
		{"over-total-limit", "browser:one:seedance-2.0", 9, 25 << 20, "200MB"},
		{"over-count-limit", "browser:one:seedance-2.0", 10, 1 << 20, "9 张"},
		{"legacy-remains-five", "", 1, 10 << 20, "5MB"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := newTestService(t)
			s.assets = browserLargeImages{buffer, tc.size}
			n := NodeDTO{ID: "v", Role: roleVideo, Model: tc.model, Video: &VideoParamsDTO{Mode: "omni"}}
			for i := 0; i < tc.count; i++ {
				n.Attachments = append(n.Attachments, AttachmentDTO{AssetID: fmt.Sprint(i), Kind: "img"})
			}
			req := taskRequest(n, "r")
			req.Input = "{{参考图:0}}"
			err := s.prepareVideoReferences(testWorkflowContext(), n, nil, nil, &req)
			if tc.want != "" {
				if err == nil || !strings.Contains(err.Error(), tc.want) {
					t.Fatal(err)
				}
				if tc.model != "" {
					var business *errs.Error
					if !errors.As(err, &business) || business.Code != 60041 {
						t.Fatal("local diagnostic would be hidden", err)
					}
				}
				return
			}
			if err != nil || len(req.Images) != tc.count || req.Input != "【图片1】" {
				t.Fatal(err, len(req.Images), req.Input)
			}
			for _, im := range req.Images {
				if im.Data != nil || im.URL != "" {
					t.Fatal("browser references should retain IDs only")
				}
			}
		})
	}
}

func TestBrowserSubmitAcceptsNineLargeReferencedImages(t *testing.T) {
	s, ctx, token, device := browserFixture(t)
	imageData := make([]byte, 20<<20)
	copy(imageData, videoReferenceImageFixture(t, "png"))
	s.assets = browserLargeImages{imageData, len(imageData)}
	detail, err := s.Create(ctx, "large references")
	if err != nil {
		t.Fatal(err)
	}
	n := NodeDTO{ID: "v", Title: "38", Role: roleVideo, Model: "browser:" + device + ":seedance-2.0-fast", Input: "{{参考图:0}} 与 {{参考图:8}}", Video: &VideoParamsDTO{Mode: "omni", DurationSec: 15, Resolution: "720p", AspectRatio: "16:9"}}
	for i := range 9 {
		n.Attachments = append(n.Attachments, AttachmentDTO{AssetID: fmt.Sprint(i), Name: fmt.Sprintf("reference%d.png", i), Kind: "img"})
	}
	if err := s.Save(ctx, detail.Workflow.ID, SaveReq{Name: "large references", Nodes: []NodeDTO{n}}); err != nil {
		t.Fatal(err)
	}
	id, err := s.StartRun(ctx, detail.Workflow.ID, n.ID, "single")
	if err != nil {
		t.Fatal(err)
	}
	j, err := s.ClaimBrowserVideo(ctx, token)
	if err != nil || j.ID != id || len(j.References) != 9 || !strings.Contains(j.Prompt, "【图片1】 与 【图片9】") {
		t.Fatal(j, err)
	}
	_, _, data, err := s.BrowserReference(ctx, token, id, "0")
	if err != nil || len(data) != 20<<20 {
		t.Fatal(err, len(data))
	}
	if _, _, _, err := s.BrowserReference(ctx, token, id, "not-selected"); err == nil {
		t.Fatal("unselected asset permitted")
	}
	s.assets = browserLargeImages{make([]byte, 31<<20), 31 << 20}
	if _, _, _, err := s.BrowserReference(ctx, token, id, "0"); err == nil {
		t.Fatal("changed oversized asset permitted")
	}
}
