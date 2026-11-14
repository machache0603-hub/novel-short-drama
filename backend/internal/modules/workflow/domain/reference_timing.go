package domain

import (
	"regexp"
	"slices"
)

// 只记录原素材身份、字节数和单调时钟测得的毫秒；不是上传或生成回执。
type ReferenceTiming struct {
	AssetID          string `json:"assetId"`
	SHA256           string `json:"sha256"`
	ReferenceIndex   int    `json:"referenceIndex"`
	Bytes            int64  `json:"bytes"`
	DownloadMs       *int64 `json:"downloadMs,omitempty"`
	PageTransferMs   *int64 `json:"pageTransferMs,omitempty"`
	PageValidationMs *int64 `json:"pageValidationMs,omitempty"`
	SDKUploadMs      *int64 `json:"sdkUploadMs,omitempty"`
	AuthorizationMs  *int64 `json:"authorizationMs,omitempty"`
	ServerUploadMs   *int64 `json:"serverUploadMs,omitempty"`
	BindingMs        *int64 `json:"bindingMs,omitempty"`
}

var referenceTimingID = regexp.MustCompile(`^[\w:-]{1,200}$`)
var referenceTimingHash = regexp.MustCompile(`^[a-f0-9]{64}$`)

func (t ReferenceTiming) Valid() bool {
	if !referenceTimingID.MatchString(t.AssetID) || t.AssetID == "0" || !referenceTimingHash.MatchString(t.SHA256) || t.ReferenceIndex < 0 || t.ReferenceIndex > 10 || t.Bytes < 1 || t.Bytes > 100<<20 {
		return false
	}
	for _, ms := range t.milliseconds() {
		if ms != nil && (*ms < 0 || *ms > 86_400_000) {
			return false
		}
	}
	return true
}

func (t *ReferenceTiming) milliseconds() []*int64 {
	return []*int64{t.DownloadMs, t.PageTransferMs, t.PageValidationMs, t.SDKUploadMs, t.AuthorizationMs, t.ServerUploadMs, t.BindingMs}
}

func ValidReferenceTimings(values []ReferenceTiming) bool {
	if len(values) > 11 {
		return false
	}
	seen := map[int]bool{}
	for _, value := range values {
		if !value.Valid() || seen[value.ReferenceIndex] {
			return false
		}
		seen[value.ReferenceIndex] = true
	}
	return true
}

// 首次实际测量保留，后续观察只补缺失段；完成先后不改变素材顺序。
func MergeReferenceTimings(before, after []ReferenceTiming) []ReferenceTiming {
	if before == nil && after == nil {
		return nil
	}
	values := map[int]ReferenceTiming{}
	for _, value := range append(append([]ReferenceTiming{}, before...), after...) {
		if !value.Valid() {
			continue
		}
		old, found := values[value.ReferenceIndex]
		if found && (old.AssetID != value.AssetID || old.SHA256 != value.SHA256 || old.Bytes != value.Bytes) {
			continue
		}
		if !found {
			old = ReferenceTiming{AssetID: value.AssetID, SHA256: value.SHA256, ReferenceIndex: value.ReferenceIndex, Bytes: value.Bytes}
		}
		dst := []**int64{&old.DownloadMs, &old.PageTransferMs, &old.PageValidationMs, &old.SDKUploadMs, &old.AuthorizationMs, &old.ServerUploadMs, &old.BindingMs}
		for i, src := range value.milliseconds() {
			if *dst[i] == nil && src != nil {
				copy := *src
				*dst[i] = &copy
			}
		}
		values[value.ReferenceIndex] = old
	}
	indexes := make([]int, 0, len(values))
	for index := range values {
		indexes = append(indexes, index)
	}
	slices.Sort(indexes)
	out := make([]ReferenceTiming, 0, len(indexes))
	for _, index := range indexes {
		out = append(out, values[index])
	}
	return out
}
