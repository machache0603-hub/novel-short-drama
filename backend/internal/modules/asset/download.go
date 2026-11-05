package asset

import (
	"path"
	"strings"
	"unicode"
	"unicode/utf8"
)

// The suggested download name never changes the asset or its path. Keep the
// real extension, discard path/control characters, and bound its UTF-8 length.
func downloadFilename(requested, original string) string {
	clean := func(value string) string {
		value = path.Base(strings.ReplaceAll(value, "\\", "/"))
		value = strings.Map(func(r rune) rune {
			if unicode.IsControl(r) || unicode.In(r, unicode.Cf) || strings.ContainsRune(`<>:"|?*`, r) {
				return -1
			}
			return r
		}, value)
		return strings.Trim(value, " .\t\r\n")
	}
	name := clean(requested)
	if name == "" {
		name = clean(original)
	}
	ext := path.Ext(clean(original))
	// A huge arbitrary suffix is not a usable format extension. The bytes and
	// Content-Type remain unchanged; keep a bounded generic download name.
	if len(ext) > 32 {
		ext = ".bin"
	}
	if strings.EqualFold(path.Ext(name), ext) && ext != "" {
		name = strings.TrimSuffix(name, path.Ext(name))
	}
	name = strings.Trim(name, " .")
	if name == "" {
		name = "download"
	}
	// Windows device names remain reserved even when an extension is present.
	stem := strings.ToUpper(strings.SplitN(name, ".", 2)[0])
	if stem == "CON" || stem == "PRN" || stem == "AUX" || stem == "NUL" ||
		(len(stem) == 4 && (strings.HasPrefix(stem, "COM") || strings.HasPrefix(stem, "LPT")) && stem[3] >= '1' && stem[3] <= '9') {
		name = "_" + name
	}
	limit := 200 - len(ext)
	for index, char := range name {
		if index+utf8.RuneLen(char) > limit {
			name = name[:index]
			break
		}
	}
	return strings.TrimRight(name, " .") + ext
}
