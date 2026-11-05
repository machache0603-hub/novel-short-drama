package filedownload

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/gif"
	"image/png"
	"testing"
)

func TestValidateImageRequiresCompleteDecodedPNG(t *testing.T) {
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 8, 8))); err != nil {
		t.Fatal(err)
	}
	mime, ext, err := ValidateImage(data.Bytes())
	if err != nil || mime != "image/png" || ext != "png" {
		t.Fatal("valid image rejected", err)
	}
	for _, truncated := range [][]byte{data.Bytes()[:33], data.Bytes()[:len(data.Bytes())-12]} {
		if _, _, err = ValidateImage(truncated); err == nil {
			t.Fatal("valid header masked incomplete image")
		}
	}
}

func TestValidateImageRequiresWholeBoundedGIF(t *testing.T) {
	var data bytes.Buffer
	frame := image.NewPaletted(image.Rect(0, 0, 8, 8), color.Palette{color.Black, color.White})
	if err := gif.EncodeAll(&data, &gif.GIF{Image: []*image.Paletted{frame, frame}, Delay: []int{0, 0}}); err != nil {
		t.Fatal(err)
	}
	if mime, _, err := ValidateImage(data.Bytes()); err != nil || mime != "image/gif" {
		t.Fatal("valid animation rejected", err)
	}
	truncated := data.Bytes()[:len(data.Bytes())-1]
	if _, err := gif.Decode(bytes.NewReader(truncated)); err != nil {
		t.Fatal("fixture must have a valid first frame", err)
	}
	if _, _, err := ValidateImage(truncated); err == nil {
		t.Fatal("complete first frame masked incomplete animation")
	}
	tooLarge := append([]byte(nil), data.Bytes()...)
	for start, frames := 0, 0; frames < 2; frames++ {
		pos := bytes.IndexByte(tooLarge[start:], 0x2c) + start
		if pos < start {
			t.Fatal("missing image descriptor")
		}
		binary.LittleEndian.PutUint16(tooLarge[pos+5:pos+7], 8192)
		binary.LittleEndian.PutUint16(tooLarge[pos+7:pos+9], 4096)
		start = pos + 10
	}
	if boundedGIF(tooLarge) {
		t.Fatal("animation exceeded total frame pixel budget")
	}
}

func TestValidateWebPChecksEntireRIFFAndChunkBoundaries(t *testing.T) {
	data := make([]byte, 30)
	copy(data, "RIFF")
	binary.LittleEndian.PutUint32(data[4:8], uint32(len(data)-8))
	copy(data[8:], "WEBPVP8 ")
	binary.LittleEndian.PutUint32(data[16:20], 10)
	if !validWebP(data) {
		t.Fatal("well formed container rejected")
	}
	if validWebP(data[:29]) {
		t.Fatal("truncated RIFF accepted")
	}
	binary.LittleEndian.PutUint32(data[16:20], 11)
	if validWebP(data) {
		t.Fatal("chunk runs past container")
	}
}
