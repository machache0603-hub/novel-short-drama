package app

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
)

type signedMIMEAsset string

func (m signedMIMEAsset) ReadAsset(context.Context, string) (AssetFile, error) {
	return AssetFile{Mime: string(m), Data: []byte("fixture")}, nil
}
func TestSignedReferenceRejectsActiveContent(t *testing.T) {
	for _, tc := range []struct {
		mime   string
		status int
	}{{"image/svg+xml", 404}, {"text/html", 404}, {"image/not-real", 404}, {"image/png", 200}, {"video/mp4", 200}, {"audio/mpeg", 200}} {
		links := newVideoAssetLinks(signedMIMEAsset(tc.mime))
		url, err := links.link(testWorkflowContext(), "https://site.example", "asset")
		if err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		links.serve(w, httptest.NewRequest("GET", url, nil))
		if w.Code != tc.status {
			t.Errorf("%s %d", tc.mime, w.Code)
		}
		if tc.status == 200 && !strings.Contains(w.Header().Get("Content-Security-Policy"), "sandbox") {
			t.Fatal("missing sandbox")
		}
	}
}
