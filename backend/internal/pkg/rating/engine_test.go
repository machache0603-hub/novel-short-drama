package rating

import (
	"math"
	"strings"
	"testing"
)

func testVersion(t *testing.T, template Template) Version {
	t.Helper()
	v, err := BuildTemplate(template, "model:test", "retail", "text")
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestTemplatesAndCombinedItems(t *testing.T) {
	tests := []struct {
		name     string
		template Template
		quantity map[string]int64
		want     int64
	}{
		{"request", Template{Mode: "per_request", UnitPrice: "0.123456"}, map[string]int64{InvocationCount: 1}, 123456},
		{"requested_duration", Template{Mode: "per_second", UnitPrice: "1.5", DurationMetric: RequestedDuration}, map[string]int64{RequestedDuration: 1500}, 2250000},
		{"output_duration", Template{Mode: "per_second", UnitPrice: "1.5", DurationMetric: OutputDuration}, map[string]int64{OutputDuration: 1001}, 1501500},
		{"provider_duration", Template{Mode: "per_second", UnitPrice: "1.5", DurationMetric: ProviderDuration}, map[string]int64{ProviderDuration: 2000}, 3000000},
		{"tokens", Template{Mode: "per_token", InputPrice: "2", OutputPrice: "3"}, map[string]int64{InputTokens: 123, OutputTokens: 456}, 1614},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			v := testVersion(t, test.template)
			result, err := Evaluate(Evaluation{Version: v, Quantities: test.quantity})
			if err != nil || result.Status != "ready" || result.TotalMicros != test.want {
				t.Fatalf("result=%+v err=%v want=%d", result, err, test.want)
			}
		})
	}
	v := testVersion(t, Template{Mode: "per_request", UnitPrice: "1"})
	v.Items = append(v.Items, Item{ID: "input", Metric: InputTokens, Basis: 1000000, RateMicros: 2000000})
	result, err := Evaluate(Evaluation{Version: v, Quantities: map[string]int64{InvocationCount: 1, InputTokens: 500000}})
	if err != nil || result.TotalMicros != 2000000 || len(result.Lines) != 2 {
		t.Fatalf("combined result=%+v err=%v", result, err)
	}
}

func TestExactTotalRoundingAndLineAllocation(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_token", InputPrice: "0.5", OutputPrice: "0.5"})
	result, err := Evaluate(Evaluation{Version: v, Quantities: map[string]int64{InputTokens: 1, OutputTokens: 1}})
	if err != nil || result.TotalMicros != 1 || result.Lines[0].ExactMicros != "1/2" || result.Lines[0].AmountMicros+result.Lines[1].AmountMicros != 1 {
		t.Fatalf("combined fractions must round once: %+v %v", result, err)
	}
	v = testVersion(t, Template{Mode: "per_token", InputPrice: "0.4", OutputPrice: "0"})
	for _, reserve := range []bool{false, true} {
		result, err = Evaluate(Evaluation{Version: v, Quantities: map[string]int64{InputTokens: 1, OutputTokens: 0}, Reserve: reserve})
		want := int64(0)
		if reserve {
			want = 1
		}
		if err != nil || result.TotalMicros != want {
			t.Fatalf("reserve=%v result=%+v err=%v", reserve, result, err)
		}
	}
}

func TestMissingZeroMinimumAndQuantityStep(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_second", UnitPrice: "1", DurationMetric: OutputDuration})
	missing, err := Evaluate(Evaluation{Version: v, Quantities: map[string]int64{RequestedDuration: 5000}})
	if err != nil || missing.Status != "review" || missing.TotalMicros != 0 || len(missing.Reasons) != 1 {
		t.Fatalf("duration sources cannot substitute: %+v %v", missing, err)
	}
	zero, err := Evaluate(Evaluation{Version: v, Quantities: map[string]int64{OutputDuration: 0}})
	if err != nil || zero.Status != "ready" || zero.TotalMicros != 0 {
		t.Fatalf("explicit zero: %+v %v", zero, err)
	}
	v.Items[0].Minimum, v.Items[0].Step = 2000, 1000
	stepped, err := Evaluate(Evaluation{Version: v, Quantities: map[string]int64{OutputDuration: 1250}})
	if err != nil || stepped.TotalMicros != 2000000 || stepped.Lines[0].ActualQuantity != 1250 || stepped.Lines[0].BillableQuantity != 2000 {
		t.Fatalf("step: %+v %v", stepped, err)
	}
}

func TestInvalidMoneyPrecisionOverflowAndPrices(t *testing.T) {
	for _, invalid := range []string{"", " 1", "1 ", "-1", "+1", "1e6", "NaN", "0.0000001", ".1", "1.", "9000000000.000001"} {
		if _, err := Micros(invalid); err == nil {
			t.Errorf("accepted invalid amount %q", invalid)
		}
	}
	for _, valid := range []string{"0", "0.000001", "123.456789", "9000000000"} {
		amount, err := Micros(valid)
		if err != nil {
			t.Fatalf("amount %q: %v", valid, err)
		}
		if roundTrip, err := Micros(Yuan(amount)); err != nil || roundTrip != amount {
			t.Fatalf("roundtrip %q: %d %v", valid, roundTrip, err)
		}
	}
	v := testVersion(t, Template{Mode: "per_request", UnitPrice: "1"})
	for name, mutate := range map[string]func(*Version){
		"zero_basis":     func(v *Version) { v.Items[0].Basis = 0 },
		"negative_rate":  func(v *Version) { v.Items[0].RateMicros = -1 },
		"unknown_metric": func(v *Version) { v.Items[0].Metric = "wall_clock_wait_ms" },
		"script": func(v *Version) {
			v.Items[0].Conditions = []Condition{{Field: "resolution", Op: "eval", Values: []string{"720p"}}}
		},
		"duplicate_field": func(v *Version) {
			v.Items[0].Conditions = []Condition{{Field: "resolution", Op: "in", Values: []string{"720p"}}, {Field: "resolution", Op: "in", Values: []string{"720p"}}}
		},
	} {
		t.Run(name, func(t *testing.T) {
			bad := CloneVersion(v)
			mutate(&bad)
			if err := Validate(bad); err == nil {
				t.Fatal("invalid version accepted")
			}
		})
	}
	v.Items[0].RateMicros = MaxMoney
	if _, err := Evaluate(Evaluation{Version: v, Quantities: map[string]int64{InvocationCount: math.MaxInt64}}); err == nil {
		t.Fatal("amount overflow accepted")
	}
	v.Items[0].RateMicros, v.Items[0].Step = 1, 2
	if _, err := Evaluate(Evaluation{Version: v, Quantities: map[string]int64{InvocationCount: math.MaxInt64}}); err == nil {
		t.Fatal("quantity step overflow accepted")
	}
	if Fingerprint(func() {}) != "" {
		t.Fatal("unserializable value must not have an apparently valid fingerprint")
	}
}

func TestOfferingCoverageUniquenessAndCapabilities(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_request", ResolutionPrices: map[string]string{"720p": "1", "1080p": "2"}})
	o := Offering{Subject: v.Subject, Kind: v.Kind, Scope: v.Scope, Metrics: []string{InvocationCount}, Domains: map[string][]string{"resolution": {"720p", "1080p"}}, Candidates: []Candidate{{ID: "a", Active: true, Metrics: []string{InvocationCount}}}}
	if err := ValidateOffering(v, o); err != nil {
		t.Fatal(err)
	}
	missing := CloneVersion(v)
	missing.Items = missing.Items[:1]
	if err := ValidateOffering(missing, o); err == nil {
		t.Fatal("unpriced specification accepted")
	}
	duplicate := CloneVersion(v)
	duplicate.Items = append(duplicate.Items, Item{ID: "overlap", Metric: InvocationCount, Basis: 1, RateMicros: 10, Conditions: []Condition{{Field: "resolution", Op: "in", Values: []string{"720p"}}}})
	if err := ValidateOffering(duplicate, o); err == nil {
		t.Fatal("overlapping specification accepted")
	}
	o.Candidates = append(o.Candidates, Candidate{ID: "b", Active: true})
	if err := ValidateOffering(v, o); err == nil {
		t.Fatal("incompatible fallback accepted")
	}
	o.Candidates[1].Active = false
	if err := ValidateOffering(v, o); err != nil {
		t.Fatal(err)
	}
	o.Domains["resolution"] = []string{"720p", "720p"}
	if err := ValidateOffering(v, o); err == nil {
		t.Fatal("duplicate specification domain accepted")
	}
}

func TestDescriptionPreservesBasisAndAllConditions(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_request", UnitPrice: "1"})
	v.Items[0].Basis = 10
	v.Items[0].Conditions = []Condition{{Field: "resolution", Op: "in", Values: []string{"720p"}}, {Field: "audio", Op: "in", Values: []string{"true"}}}
	d := Describe(v)
	if !strings.Contains(d.Label, "¥1/10次") || !strings.Contains(d.Label, "resolution=720p") || !strings.Contains(d.Label, "audio=true") {
		t.Fatalf("incomplete price display: %+v", d)
	}
	v.Items[0].Metric, v.Items[0].Basis = OutputDuration, 2500
	if d = Describe(v); !strings.Contains(d.Label, "2500毫秒（按输出媒体时长）") {
		t.Fatalf("duration basis changed in display: %+v", d)
	}
	v.Items[0].Minimum = 500
	if d = Describe(v); !strings.Contains(d.Label, "步长 1毫秒，最低 500毫秒") || !strings.Contains(d.Detail, "计量步长 1毫秒、最低计费量 500毫秒") {
		t.Fatalf("default base-unit step displayed as zero: %+v", d)
	}
	for _, clause := range []string{"逻辑模型调用", "保存失败仍计费", "由平台承担", "输出媒体时长", "合计后四舍五入"} {
		if !strings.Contains(d.Detail, clause) {
			t.Fatalf("missing charging policy %q: %+v", clause, d)
		}
	}
	v.Scope = "personal_reference"
	if d = Describe(v); d.Status != "own" || !strings.Contains(d.Detail, "参考估算") {
		t.Fatalf("reference cost mislabeled as actual: %+v", d)
	}
}

func TestMediaTokenDescriptionExplainsUnknownBudgetWithoutCallingItEstimate(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_token", InputPrice: "1", OutputPrice: "2"})
	v.Kind = "image"
	d := Describe(v)
	for _, clause := range []string{"无法预估用量", "当前可用余额", "明确预算上限", "冻结授权", "不是预计费用", "未用预留释放"} {
		if !strings.Contains(d.Detail, clause) {
			t.Fatalf("unknown budget policy missing %q: %+v", clause, d)
		}
	}
	for i := range v.Items {
		v.Items[i].RateMicros = 0
	}
	if d = Describe(v); d.Status != "free" || strings.Contains(d.Detail, "当前可用余额") {
		t.Fatalf("explicit free price described as reserving balance: %+v", d)
	}
}
