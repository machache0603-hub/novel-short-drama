package rating

import (
	"math"
	"testing"
)

func tokenFact() Fact {
	return Fact{OperationID: "operation", InvocationID: "invocation", AttemptID: "attempt-a", Metric: InputTokens, Quantity: 20, Source: SourceProvider, ReceiptID: "receipt", Version: 2, Kind: "cumulative", Final: true}
}

func TestCumulativeFactsUseHighestFinalVersionWithoutDoubleCounting(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_token", InputPrice: "1", OutputPrice: "0"})
	final := tokenFact()
	intermediate := final
	intermediate.Version, intermediate.Quantity, intermediate.Final = 1, 10, false
	for _, facts := range [][]Fact{{intermediate, final, final}, {final, final, intermediate}} {
		quantity, err := QuantitiesFor(v, facts, "operation", "invocation", "attempt-a")
		if err != nil || quantity[InputTokens] != 20 {
			t.Fatalf("cumulative receipts double counted: %+v %v", quantity, err)
		}
	}
	intermediate.Version = 3
	if _, err := Quantities(v, []Fact{final, intermediate}, "attempt-a"); err == nil {
		t.Fatal("new nonfinal receipt regressed finalized usage")
	}
}

func TestFactsNeverMixOperationsInvocationsOrAttempts(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_token", InputPrice: "1", OutputPrice: "0"})
	a := tokenFact()
	b := a
	b.AttemptID, b.Quantity = "attempt-b", 100
	quantity, err := QuantitiesFor(v, []Fact{b, a}, "operation", "invocation", "attempt-a")
	if err != nil || quantity[InputTokens] != 20 {
		t.Fatalf("failed candidate included in retail: %+v %v", quantity, err)
	}
	if _, err := Quantities(v, []Fact{b, a}, ""); err == nil {
		t.Fatal("unspecified attempt summed multiple candidates")
	}
	for _, field := range []string{"operation", "invocation", "attempt"} {
		t.Run(field, func(t *testing.T) {
			bad := a
			switch field {
			case "operation":
				bad.OperationID = "other-operation"
			case "invocation":
				bad.InvocationID = "other-invocation"
			case "attempt":
				bad.AttemptID = ""
			}
			if _, err := QuantitiesFor(v, []Fact{a, bad}, "operation", "invocation", "attempt-a"); err == nil {
				t.Fatal("identity contamination accepted")
			}
		})
	}
	if _, err := EvaluateInvocationFacts(v, nil, []Fact{a}, "other", "invocation", "attempt-a", "succeeded"); err == nil {
		t.Fatal("fact of another valid invocation charged to this one")
	}
}

func TestConflictingAndUntrustedReceiptsRequireReview(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_token", InputPrice: "1", OutputPrice: "0"})
	v.Legacy = true
	base := tokenFact()
	mutations := map[string]func(*Fact){
		"same_version_quantity": func(f *Fact) { f.Quantity++ },
		"same_version_final":    func(f *Fact) { f.Final = false },
		"receipt_identity":      func(f *Fact) { f.ReceiptID = "other" },
		"negative":              func(f *Fact) { f.Quantity = -1 },
		"zero_version":          func(f *Fact) { f.Version = 0 },
		"source_estimate":       func(f *Fact) { f.Source = "estimated" },
		"source_change":         func(f *Fact) { f.Version++; f.Source = SourceLegacy },
		"counter_decrease":      func(f *Fact) { f.Version++; f.Quantity-- },
		"final_correction":      func(f *Fact) { f.Version++; f.Quantity++ },
		"mixed_kind":            func(f *Fact) { f.Kind = "delta" },
	}
	for name, mutate := range mutations {
		t.Run(name, func(t *testing.T) {
			bad := base
			mutate(&bad)
			for _, facts := range [][]Fact{{base, bad}, {bad, base}} {
				if _, err := QuantitiesFor(v, facts, "operation", "invocation", "attempt-a"); err == nil {
					t.Fatal("conflict silently selected by arrival order")
				}
			}
		})
	}
}

func TestDeltaFactsDeduplicateByReceiptAndCheckOverflow(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_token", InputPrice: "1", OutputPrice: "0"})
	first := tokenFact()
	first.ReceiptID, first.Version, first.Kind, first.Quantity = "delta-a", 1, "delta", 10
	second := first
	second.ReceiptID, second.Quantity = "delta-b", 20
	pending := second
	pending.ReceiptID, pending.Final, pending.Quantity = "delta-c", false, 1000
	quantity, err := Quantities(v, []Fact{second, first, first, pending}, "attempt-a")
	if err != nil || quantity[InputTokens] != 30 {
		t.Fatalf("delta receipt duplicate or intermediate charge: %+v %v", quantity, err)
	}
	first.Quantity = math.MaxInt64
	if _, err := Quantities(v, []Fact{first, second}, "attempt-a"); err == nil {
		t.Fatal("quantity sum overflow accepted")
	}
}

func TestFrozenRequestSourceAndLogicalInvocationCount(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_second", UnitPrice: "1", DurationMetric: RequestedDuration})
	request := tokenFact()
	request.Metric, request.Source, request.Quantity, request.Final = RequestedDuration, SourceRequest, 5000, false
	changed := request
	changed.Version, changed.Quantity, changed.Final = 3, 6000, true
	if _, err := Quantities(v, []Fact{request, changed}, "attempt-a"); err == nil {
		t.Fatal("validated request changed after admission")
	}
	request.Source = SourceProvider
	if _, err := Quantities(v, []Fact{request}, "attempt-a"); err == nil {
		t.Fatal("provider duration passed off as validated request duration")
	}
	count := tokenFact()
	count.Metric, count.Source, count.Quantity = InvocationCount, SourceSuccess, 1
	perRequest := testVersion(t, Template{Mode: "per_request", UnitPrice: "1"})
	result, err := EvaluateInvocationFacts(perRequest, nil, []Fact{count, count}, "operation", "invocation", "attempt-a", "succeeded")
	if err != nil || result.TotalMicros != 1000000 {
		t.Fatalf("tool-only logical success should count once: %+v %v", result, err)
	}
	count.Quantity = 2
	if _, err := Quantities(perRequest, []Fact{count}, "attempt-a"); err == nil {
		t.Fatal("technical retries inflated logical invocation count")
	}
}

func TestIntermediateMissingAndExplicitZeroFacts(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_token", InputPrice: "1", OutputPrice: "0"})
	input := tokenFact()
	input.Final = false
	output := input
	output.Metric, output.Quantity, output.Final = OutputTokens, 0, true
	result, err := EvaluateFacts(v, nil, []Fact{input, output}, "attempt-a", "succeeded")
	if err != nil || result.Status != "review" {
		t.Fatalf("intermediate usage treated as actual: %+v %v", result, err)
	}
	input.Quantity, input.Final = 0, true
	result, err = EvaluateFacts(v, nil, []Fact{input, output}, "attempt-a", "succeeded")
	if err != nil || result.Status != "ready" || result.TotalMicros != 0 {
		t.Fatalf("explicit zero rejected as missing: %+v %v", result, err)
	}
	cache := input
	cache.Metric = "cache_read_tokens"
	if _, err := Quantities(v, []Fact{input, output, cache}, "attempt-a"); err == nil {
		t.Fatal("unsupported overlapping cache metric accepted")
	}
}

func TestExecutionAndStorageFailureChargingPolicy(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_request", UnitPrice: "1"})
	count := tokenFact()
	count.Metric, count.Source, count.Quantity = InvocationCount, SourceSuccess, 1
	for status, want := range map[string]string{"succeeded": "ready", "succeeded_storage_failed": "ready", "failed": "exempt", "refunded": "exempt", "timed_out": "review", "cancelled": "review", "disconnected": "review"} {
		t.Run(status, func(t *testing.T) {
			result, err := EvaluateFacts(v, nil, []Fact{count}, "attempt-a", status)
			if err != nil || result.Status != want {
				t.Fatalf("status=%s result=%+v err=%v", status, result, err)
			}
		})
	}
	v.Policy.StorageFailure = "refund"
	if result, err := EvaluateFacts(v, nil, []Fact{count}, "attempt-a", "succeeded_storage_failed"); err != nil || result.Status != "exempt" || result.TotalMicros != 0 {
		t.Fatalf("explicit storage failure refund: %+v %v", result, err)
	}
}

func TestLegacyReportedCostCannotBecomeNewPricingPolicy(t *testing.T) {
	v := testVersion(t, Template{Mode: "per_request", UnitPrice: "0.000001"})
	v.Items[0].Metric = LegacyReportedCost
	if err := Validate(v); err == nil {
		t.Fatal("legacy passthrough exposed to new pricing")
	}
	v.Legacy, v.LegacyMode = true, "provider_passthrough"
	amount := tokenFact()
	amount.Metric, amount.Quantity, amount.Source = LegacyReportedCost, 123456, SourceLegacy
	result, err := EvaluateFacts(v, nil, []Fact{amount}, "attempt-a", "succeeded")
	if err != nil || result.TotalMicros != 123456 {
		t.Fatalf("legacy customer cost must remain exact: %+v %v", result, err)
	}
	amount.Source = SourceProvider
	if _, err := Quantities(v, []Fact{amount}, "attempt-a"); err == nil {
		t.Fatal("unqualified provider amount treated as legacy retail passthrough")
	}
}
