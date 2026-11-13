package app

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/gif"
	"image/jpeg"
	"image/png"
	"testing"
)

// 只含本地生成的 4×3 色块，不访问远端素材。
func videoReferenceImageFixture(t *testing.T, format string) []byte {
	t.Helper()
	if format == "webp" {
		data, err := base64.StdEncoding.DecodeString("UklGRh4AAABXRUJQVlA4TBEAAAAvA4AAAAdQqFKUsf+BiOh/AAA=")
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	var out bytes.Buffer
	img := image.NewRGBA(image.Rect(0, 0, 4, 3))
	var err error
	switch format {
	case "png":
		err = png.Encode(&out, img)
	case "jpeg":
		err = jpeg.Encode(&out, img, nil)
	case "gif":
		err = gif.Encode(&out, img, nil)
	default:
		t.Fatalf("unknown local fixture format %s", format)
	}
	if err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func videoReferenceOversizedPNG(t *testing.T) []byte {
	t.Helper()
	data := append([]byte(nil), videoReferenceImageFixture(t, "png")...)
	binary.BigEndian.PutUint32(data[16:20], 7000)
	binary.BigEndian.PutUint32(data[20:24], 6000)
	binary.BigEndian.PutUint32(data[29:33], crc32.ChecksumIEEE(data[12:29]))
	return data
}
