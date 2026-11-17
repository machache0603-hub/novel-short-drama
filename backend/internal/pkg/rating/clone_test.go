package rating

import (
	"context"
	"testing"
)

func TestQuoteFreezesAllMutableInputsAndAuthorization(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_request", ResolutionPrices: map[string]string{"720p": "1"}})
	spec := Specification{"resolution": "720p"}
	expected := map[string]int64{InvocationCount: 1}
	quote, err := MakeQuote(v, spec, expected, 1000000)
	if err != nil {
		t.Fatal(err)
	}
	before := Fingerprint(quote)
	v.Items[0].RateMicros = 9000000
	v.Items[0].Conditions[0].Values[0] = "1080p"
	v.Domains["resolution"][0] = "1080p"
	spec["resolution"] = "1080p"
	expected[InvocationCount] = 9
	if Fingerprint(quote) != before || quote.Version.Items[0].RateMicros != 1000000 || quote.Specification["resolution"] != "720p" || quote.Expected[InvocationCount] != 1 || quote.Version.Domains["resolution"][0] != "720p" {
		t.Fatalf("frozen quote mutated: %+v", quote)
	}
	if _, err := MakeQuote(quote.Version, quote.Specification, quote.Expected, 0); err == nil {
		t.Fatal("zero authorization interpreted as unlimited")
	}
	if _, err := MakeQuote(quote.Version, quote.Specification, nil, 1000000); err == nil {
		t.Fatal("missing quantity turned into zero")
	}
	free := testVersion(t, Template{Mode: "per_request", UnitPrice: "0"})
	if q, err := MakeQuote(free, nil, map[string]int64{InvocationCount: 1}, 0); err != nil || q.ReservedMicros != 0 || !q.EstimateKnown {
		t.Fatalf("explicit free price: %+v %v", q, err)
	}
	freeTokens := testVersion(t, Template{Mode: "per_token", InputPrice: "0", OutputPrice: "0"})
	q, err := MakeQuote(freeTokens, nil, nil, 0)
	if err != nil || !q.EstimateKnown || q.EstimatedMicros != 0 || len(q.Expected) != 0 {
		t.Fatalf("free unknown usage quote: %+v %v", q, err)
	}
	result, err := Evaluate(Evaluation{Version: q.Version})
	if err != nil || result.Status != "review" || len(result.Reasons) != 2 {
		t.Fatalf("free pricing must not fabricate actual zero usage: %+v %v", result, err)
	}
	if IsFree(Version{}) {
		t.Fatal("missing price is not free")
	}
}

func TestSnapshotCopiesBothEnteringAndLeavingContext(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_request", ResolutionPrices: map[string]string{"720p": "1"}})
	ctx := WithSnapshot(context.Background(), v)
	v.Items[0].RateMicros = 9000000
	v.Domains["resolution"][0] = "1080p"
	one, ok := Snapshot(ctx)
	if !ok || one.Items[0].RateMicros != 1000000 || one.Domains["resolution"][0] != "720p" {
		t.Fatalf("context input alias: %+v", one)
	}
	one.Items[0].RateMicros = 8000000
	one.Items[0].Conditions[0].Values[0] = "1080p"
	again, _ := Snapshot(ctx)
	if again.Items[0].RateMicros != 1000000 || again.Items[0].Conditions[0].Values[0] != "720p" {
		t.Fatalf("context output alias: %+v", again)
	}
}

func TestQuoteCopiesExplicitAuthorizationCeilings(t *testing.T) {
	ceiling, legacy := int64(100), int64(200)
	original := Quote{AuthorizationCeilingMicros: &ceiling, LegacyAuthorizationCeiling: &legacy}
	cloned := CloneQuote(original)
	ceiling, legacy = 900, 900
	if *cloned.AuthorizationCeilingMicros != 100 || *cloned.LegacyAuthorizationCeiling != 200 {
		t.Fatal("frozen authorization shared mutable ceiling pointers")
	}
}
