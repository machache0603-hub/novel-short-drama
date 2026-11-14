package contract

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func limitValue[T any](value T) *T { return &value }

func TestImageReferenceLimitsDefaultAndOptionalJSON(t *testing.T) {
	for _, raw := range []string{"null", "{}"} {
		var limits *ImageReferenceLimits
		if err := json.Unmarshal([]byte(raw), &limits); err != nil {
			t.Fatal(err)
		}
		if !limits.IsDefault() || limits.Validate(true) != nil {
			t.Fatal("empty config no longer defaults")
		}
		for _, async := range []bool{true, false} {
			got := limits.Effective(14, async)
			if got.MaxReferences != 14 || got.MaxImageBytes != 50<<20 || got.MaxTotalBytes != 80<<20 || got.AutoCompress != async || got.CompressionThresholdBytes != 2<<20 || got.CompressionMaxEdge != 3072 || got.MaxRequestBytes != map[bool]int64{true: 48 << 20, false: 0}[async] {
				t.Fatal(got)
			}
		}
		if limits.Effective(7, true).MaxReferences != 7 {
			t.Fatal("model maximum ignored")
		}
	}
	falseValue := false
	limits := &ImageReferenceLimits{AutoCompress: &falseValue, MaxReferences: limitValue(32)}
	copy := limits.Clone()
	*copy.MaxReferences = 1
	if *limits.MaxReferences != 32 || copy.IsDefault() || limits.Effective(14, true).AutoCompress {
		t.Fatal("pointer alias or explicit false lost")
	}
	raw, _ := json.Marshal(limits)
	var roundTrip ImageReferenceLimits
	if json.Unmarshal(raw, &roundTrip) != nil || !reflect.DeepEqual(limits, &roundTrip) {
		t.Fatal(string(raw))
	}
}

func TestImageReferenceLimitsRangesAndCrossValidation(t *testing.T) {
	for _, tc := range []struct {
		raw, contains string
		async         bool
	}{
		{`{"maxReferences":0}`, "1～32", true}, {`{"maxReferences":33}`, "1～32", true},
		{`{"maxImageBytes":1048575}`, "1～100MB", true}, {`{"maxImageBytes":104857601}`, "1～100MB", true},
		{`{"maxTotalBytes":1048575}`, "1～300MB", true}, {`{"maxTotalBytes":314572801}`, "1～300MB", true},
		{`{"maxRequestBytes":0}`, "1～512MB", true}, {`{"maxRequestBytes":536870913}`, "1～512MB", true},
		{`{"maxImageBytes":104857600}`, "不得小于", true}, {`{"maxTotalBytes":1048576}`, "不得小于", true},
		{`{"compressionThresholdBytes":262143}`, "256KB", true}, {`{"compressionThresholdBytes":52428801}`, "不得超过", true},
		{`{"compressionMaxEdge":511}`, "512～8192", true}, {`{"compressionMaxEdge":8193}`, "512～8192", true},
		{`{"maxImageBytes":1048576,"maxTotalBytes":1048576}`, "不得超过", true},
		{`{"autoCompress":false}`, "不支持自动压缩", false},
	} {
		t.Run(tc.raw, func(t *testing.T) {
			var value ImageReferenceLimits
			if err := json.Unmarshal([]byte(tc.raw), &value); err != nil {
				t.Fatal(err)
			}
			if err := value.Validate(tc.async); err == nil || !strings.Contains(err.Error(), tc.contains) {
				t.Fatal(err)
			}
		})
	}
	for _, raw := range []string{
		`{"maxReferences":1,"maxImageBytes":1048576,"maxTotalBytes":1048576,"compressionThresholdBytes":262144,"compressionMaxEdge":512,"maxRequestBytes":1048576}`,
		`{"maxReferences":32,"maxImageBytes":104857600,"maxTotalBytes":314572800,"compressionThresholdBytes":104857600,"compressionMaxEdge":8192,"maxRequestBytes":536870912,"autoCompress":false}`,
	} {
		var value ImageReferenceLimits
		_ = json.Unmarshal([]byte(raw), &value)
		if err := value.Validate(true); err != nil {
			t.Fatal(err)
		}
	}
	var sync ImageReferenceLimits
	_ = json.Unmarshal([]byte(`{"maxImageBytes":1048576,"maxTotalBytes":1048576,"maxRequestBytes":1048576}`), &sync)
	if err := sync.Validate(false); err != nil {
		t.Fatal(err)
	}
	for _, raw := range []string{`{"maxReferences":1.5}`, `{"maxImageBytes":"50MB"}`, `{"autoCompress":0}`} {
		var value ImageReferenceLimits
		if json.Unmarshal([]byte(raw), &value) == nil {
			t.Fatal("non-integer or wrong type accepted", raw)
		}
	}
}

func TestImageReferenceBoundsAreStrictAndUseEffectiveValues(t *testing.T) {
	limits := DefaultImageReferenceLimits(2, true)
	limits.MaxImageBytes = 30 << 20
	limits.MaxTotalBytes = 45 << 20
	limits.MaxRequestBytes = 5 << 20
	for _, tc := range []struct {
		count         int
		single, total int64
		want          string
	}{{3, 0, 0, "2 张"}, {1, 30 << 20, 30 << 20, "30MB"}, {2, 20 << 20, 45 << 20, "45MB"}} {
		if err := limits.ImageReferenceBounds.Validate(tc.count, tc.single, tc.total); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatal(err)
		}
	}
	if limits.ImageReferenceBounds.Validate(2, (30<<20)-1, (45<<20)-1) != nil || limits.ValidateRequestBytes(5<<20) != nil {
		t.Fatal("changed strict raw/inclusive body boundary")
	}
	if err := limits.ValidateRequestBytes((5 << 20) + 1); err == nil || !strings.Contains(err.Error(), "5MB") {
		t.Fatal(err)
	}
	limits.MaxRequestBytes = 0
	if limits.ValidateRequestBytes(1<<35) != nil {
		t.Fatal("sync default is unlimited")
	}
	if err := ValidateImageReferenceSizes([]ImageReferenceDTO{{Data: make([]byte, 1<<20)}}, EffectiveImageReferenceLimits{ImageReferenceBounds: ImageReferenceBounds{MaxReferences: 1, MaxImageBytes: 1 << 20, MaxTotalBytes: 2 << 20}}); err == nil || !strings.Contains(err.Error(), "1MB") {
		t.Fatal(err)
	}
}
