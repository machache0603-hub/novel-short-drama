package imagetasks

import (
	"bytes"
	"encoding/binary"
	"image"
)

// JPEG decoders return unrotated pixels; browsers honor EXIF orientation. Read
// only the bounded APP1/IFD0 orientation field so canvas previews match them.
func referenceJPEGOrientation(data []byte) int {
	if len(data) < 4 || data[0] != 0xff || data[1] != 0xd8 {
		return 1
	}
	for pos := 2; pos+4 <= len(data); {
		if data[pos] != 0xff {
			return 1
		}
		marker := data[pos+1]
		if marker == 0xda || marker == 0xd9 {
			return 1
		}
		if marker == 0xff {
			pos++
			continue
		}
		n := int(binary.BigEndian.Uint16(data[pos+2 : pos+4]))
		if n < 2 || pos+2+n > len(data) {
			return 1
		}
		segment := data[pos+4 : pos+2+n]
		if marker == 0xe1 && len(segment) >= 14 && bytes.Equal(segment[:6], []byte("Exif\x00\x00")) {
			return referenceTIFFOrientation(segment[6:])
		}
		pos += 2 + n
	}
	return 1
}

func referenceTIFFOrientation(data []byte) int {
	var order binary.ByteOrder
	if len(data) < 8 {
		return 1
	}
	switch string(data[:2]) {
	case "II":
		order = binary.LittleEndian
	case "MM":
		order = binary.BigEndian
	default:
		return 1
	}
	if order.Uint16(data[2:4]) != 42 {
		return 1
	}
	offset := uint64(order.Uint32(data[4:8]))
	if offset+2 > uint64(len(data)) {
		return 1
	}
	count := int(order.Uint16(data[offset : offset+2]))
	for pos, i := int(offset)+2, 0; i < count && pos+12 <= len(data); pos, i = pos+12, i+1 {
		if order.Uint16(data[pos:pos+2]) == 0x0112 && order.Uint16(data[pos+2:pos+4]) == 3 && order.Uint32(data[pos+4:pos+8]) == 1 {
			n := int(order.Uint16(data[pos+8 : pos+10]))
			if n >= 1 && n <= 8 {
				return n
			}
		}
	}
	return 1
}

func orientReference(src *image.RGBA, orientation int) *image.RGBA {
	if orientation <= 1 || orientation > 8 {
		return src
	}
	w, h := src.Bounds().Dx(), src.Bounds().Dy()
	dw, dh := w, h
	if orientation >= 5 {
		dw, dh = h, w
	}
	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	for y := 0; y < dh; y++ {
		for x := 0; x < dw; x++ {
			sx, sy := x, y
			switch orientation {
			case 2:
				sx = w - 1 - x
			case 3:
				sx, sy = w-1-x, h-1-y
			case 4:
				sy = h - 1 - y
			case 5:
				sx, sy = y, x
			case 6:
				sx, sy = y, h-1-x
			case 7:
				sx, sy = w-1-y, h-1-x
			case 8:
				sx, sy = w-1-y, x
			}
			dst.SetRGBA(x, y, src.RGBAAt(sx, sy))
		}
	}
	return dst
}

// PNG/WebP may carry EXIF too. Chunk lengths are checked before any slice.
func referenceChunks(data []byte, mime string, visit func(string, []byte) bool) {
	if mime == "image/png" {
		for pos := 8; pos+12 <= len(data); {
			n := uint64(binary.BigEndian.Uint32(data[pos : pos+4]))
			if n > uint64(len(data)-pos-12) {
				return
			}
			if visit(string(data[pos+4:pos+8]), data[pos+8:pos+8+int(n)]) {
				return
			}
			pos += int(n) + 12
		}
	} else if mime == "image/webp" {
		for pos := 12; pos+8 <= len(data); {
			n := uint64(binary.LittleEndian.Uint32(data[pos+4 : pos+8]))
			if n > uint64(len(data)-pos-8) {
				return
			}
			if visit(string(data[pos:pos+4]), data[pos+8:pos+8+int(n)]) {
				return
			}
			pos += 8 + int(n) + int(n%2)
		}
	}
}
func referenceOrientation(data []byte, mime string) int {
	if mime == "image/jpeg" {
		return referenceJPEGOrientation(data)
	}
	orientation := 1
	referenceChunks(data, mime, func(kind string, content []byte) bool {
		if kind != "eXIf" && kind != "EXIF" {
			return false
		}
		content = bytes.TrimPrefix(content, []byte("Exif\x00\x00"))
		orientation = referenceTIFFOrientation(content)
		return true
	})
	return orientation
}
func animatedReference(data []byte, mime string) bool {
	animated := false
	referenceChunks(data, mime, func(kind string, _ []byte) bool {
		animated = kind == "acTL" || kind == "ANIM" || kind == "ANMF"
		return animated
	})
	return animated
}
