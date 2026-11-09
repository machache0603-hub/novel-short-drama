package filedownload

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/gif"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
)

const maxImagePixels int64 = 32 * 1024 * 1024

// ValidateImage checks complete supported image payloads before assets become
// visible. Standard formats are fully decoded after a pixel/memory bound. WebP
// has no standard-library decoder, so its RIFF payload and chunk boundaries are
// checked without introducing transcoding or a new dependency.
func ValidateImage(data []byte) (mime, ext string, err error) {
	if int64(len(data)) > MaxBytes {
		return "", "", invalidImage(data, "too_large", "byte limit exceeded")
	}
	if len(data) == 0 {
		return "", "", invalidImage(data, "decode_failed", "empty payload")
	}
	mime = http.DetectContentType(data)
	ext = map[string]string{"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}[mime]
	if ext == "" {
		return "", "", invalidImage(data, "unsupported_format", "supported formats: PNG/JPEG/GIF/WebP")
	}
	if ext == "webp" {
		if !validWebP(data) {
			return "", "", invalidImage(data, "decode_failed", "invalid WebP chunk structure")
		}
		return mime, ext, nil
	}
	config, _, decodeErr := image.DecodeConfig(bytes.NewReader(data))
	if decodeErr != nil {
		return "", "", invalidImage(data, "decode_failed", decodeErr.Error())
	}
	if config.Width <= 0 || config.Height <= 0 {
		return "", "", invalidImage(data, "decode_failed", "invalid dimensions")
	}
	if int64(config.Width) > maxImagePixels/int64(config.Height) {
		return "", "", invalidImage(data, "too_large", "pixel limit exceeded")
	}
	if ext == "gif" {
		// DecodeAll allocates each frame. Bound the entire animation before
		// decoding, so a small compressed payload cannot expand without limit.
		limited := false
		if !boundedGIFLimit(data, &limited) {
			if limited {
				return "", "", invalidImage(data, "too_large", "GIF frame/pixel limit exceeded")
			}
			return "", "", invalidImage(data, "decode_failed", "invalid GIF frame structure")
		}
		_, decodeErr = gif.DecodeAll(bytes.NewReader(data))
	} else {
		_, _, decodeErr = image.Decode(bytes.NewReader(data))
	}
	if decodeErr != nil {
		return "", "", invalidImage(data, "decode_failed", decodeErr.Error())
	}
	return mime, ext, nil
}

func boundedGIF(data []byte) bool {
	limited := false
	return boundedGIFLimit(data, &limited)
}

func boundedGIFLimit(data []byte, limited *bool) bool {
	if len(data) < 13 || (string(data[:6]) != "GIF87a" && string(data[:6]) != "GIF89a") {
		return false
	}
	offset := 13
	if data[10]&0x80 != 0 {
		offset += 3 * (1 << ((data[10] & 7) + 1))
	}
	skipBlocks := func() bool {
		for offset < len(data) {
			size := int(data[offset])
			offset++
			if size == 0 {
				return true
			}
			if size > len(data)-offset {
				return false
			}
			offset += size
		}
		return false
	}
	frames, pixels := 0, int64(0)
	for offset < len(data) {
		marker := data[offset]
		offset++
		switch marker {
		case 0x3b:
			return frames > 0 && offset == len(data)
		case 0x21:
			if offset >= len(data) {
				return false
			}
			offset++ // extension label; all extension payloads use sub-blocks
			if !skipBlocks() {
				return false
			}
		case 0x2c:
			if len(data)-offset < 9 {
				return false
			}
			width := int64(binary.LittleEndian.Uint16(data[offset+4 : offset+6]))
			height := int64(binary.LittleEndian.Uint16(data[offset+6 : offset+8]))
			pixels += width * height
			frames++
			if pixels > maxImagePixels || frames > 1024 {
				*limited = true
				return false
			}
			if width == 0 || height == 0 {
				return false
			}
			packed := data[offset+8]
			offset += 9
			if packed&0x80 != 0 {
				offset += 3 * (1 << ((packed & 7) + 1))
			}
			if offset >= len(data) {
				return false
			}
			offset++ // minimum LZW code size, checked by gif.DecodeAll
			if !skipBlocks() {
				return false
			}
		default:
			return false
		}
	}
	return false
}

func validWebP(data []byte) bool {
	if len(data) < 20 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WEBP" || uint64(binary.LittleEndian.Uint32(data[4:8]))+8 != uint64(len(data)) {
		return false
	}
	hasImage := false
	for offset := uint64(12); offset < uint64(len(data)); {
		if offset+8 > uint64(len(data)) {
			return false
		}
		size := uint64(binary.LittleEndian.Uint32(data[offset+4 : offset+8]))
		end := offset + 8 + size
		if end > uint64(len(data)) {
			return false
		}
		switch string(data[offset : offset+4]) {
		case "VP8 ":
			hasImage = hasImage || size >= 10
		case "VP8L":
			hasImage = hasImage || size >= 5
		case "ANMF":
			hasImage = hasImage || size >= 24
		}
		offset = end + size%2
		if offset > uint64(len(data)) {
			return false
		}
	}
	return hasImage
}
