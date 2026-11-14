package domain

import (
	"reflect"
	"strings"
	"testing"
)

func TestReferenceTimingsClosedIdentityBoundsAndMerge(t *testing.T) {
	zero, upload, later := int64(0), int64(134), int64(999)
	first := ReferenceTiming{AssetID: "asset-1", SHA256: strings.Repeat("a", 64), ReferenceIndex: 1, Bytes: 200, DownloadMs: &zero}
	second := first
	second.DownloadMs, second.SDKUploadMs = &later, &upload
	merged := MergeReferenceTimings([]ReferenceTiming{first}, []ReferenceTiming{second})
	if len(merged) != 1 || *merged[0].DownloadMs != 0 || *merged[0].SDKUploadMs != 134 {
		t.Fatal(merged)
	}
	zero = 44
	if *merged[0].DownloadMs != 0 {
		t.Fatal("耗时诊断共享可变指针")
	}
	for _, change := range []func(*ReferenceTiming){
		func(v *ReferenceTiming) { v.AssetID = "https://private/token" },
		func(v *ReferenceTiming) { v.SHA256 = "invalid" },
		func(v *ReferenceTiming) { v.ReferenceIndex = 11 },
		func(v *ReferenceTiming) { v.Bytes = 101 << 20 },
		func(v *ReferenceTiming) { v.SDKUploadMs = &later; *v.SDKUploadMs = 9007199254740992 },
	} {
		bad := first
		change(&bad)
		if bad.Valid() {
			t.Fatal("接受了无效或超出安全范围的诊断", bad)
		}
	}
	if ValidReferenceTimings([]ReferenceTiming{first, first}) || MergeReferenceTimings(nil, nil) != nil {
		t.Fatal("重复序号或旧字段空值不兼容")
	}
	conflict := first
	conflict.AssetID = "different-image"
	if !reflect.DeepEqual(MergeReferenceTimings([]ReferenceTiming{first}, []ReferenceTiming{conflict}), []ReferenceTiming{first}) {
		t.Fatal("同序号被其他图覆盖")
	}
}
