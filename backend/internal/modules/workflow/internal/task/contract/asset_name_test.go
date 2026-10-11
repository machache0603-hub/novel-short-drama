package contract

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestGeneratedAssetName(t *testing.T) {
	for _, tt := range []struct{ title, mime, fallback, want string }{
		{"云天宗山门", "image/png", "生成图片.png", "云天宗山门.png"},
		{"镜头一", "video/mp4", "provider-123.mp4", "镜头一.mp4"},
		{"旁白", "audio/mpeg", "output.mp3", "旁白.mp3"},
		{"环境声.WAV", "audio/wav", "", "环境声.wav"},
		{"9.png", "image/jpeg; charset=binary", "result.png", "9.jpg"},
		{"高度1.55", "image/png", "", "高度1.55.png"},
		{" ../人物/甲\\乙:夜?* ", "image/webp", "", "_人物_甲_乙_夜__.webp"},
		{" \n ", "video/quicktime", "", "未命名产物.mov"},
		{"...", "", "provider.webm", "未命名产物.webm"},
		{"成品", "", "unsafe.exe", "成品.bin"},
	} {
		if got := GeneratedAssetName(tt.title, tt.mime, tt.fallback); got != tt.want {
			t.Errorf("%q: got %q want %q", tt.title, got, tt.want)
		}
	}
	name := GeneratedAssetName(strings.Repeat("场景", 100), "image/png", "")
	if len(name) > 204 || !utf8.ValidString(name) || !strings.HasSuffix(name, ".png") {
		t.Fatalf("invalid long name %q", name)
	}
}
