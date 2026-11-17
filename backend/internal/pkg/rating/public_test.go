package rating

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestPublicSettlementHidesPrivateCostAndChannelIdentityWithoutMutatingSource(t *testing.T) {
	amount := int64(100)
	v := testVersion(t, Template{Mode: "per_request", UnitPrice: "1"})
	q, err := MakeQuote(v, Specification{"mode": "test"}, map[string]int64{InvocationCount: 1}, 1000000)
	if err != nil {
		t.Fatal(err)
	}
	source := &Settlement{Payer: "site", AttemptID: "call:secret-provider", Quote: &q, Facts: []Fact{tokenFact()}, Cost: &Cost{Status: "actual", ActualMicros: &amount, Currency: "CNY", Channel: "secret-channel"}, Result: &Result{Lines: []Line{{AmountMicros: 1}}}}
	public := PublicSettlement(source)
	if public.Cost != nil || public.AttemptID != "" || public.Facts[0].AttemptID != "" || public.Facts[0].ReceiptID != "" {
		t.Fatalf("private fields leaked: %+v", public)
	}
	public.Quote.Version.Items[0].RateMicros = 9
	public.Result.Lines[0].AmountMicros = 9
	if source.Quote.Version.Items[0].RateMicros != 1000000 || source.Result.Lines[0].AmountMicros != 1 || source.Facts[0].ReceiptID != "receipt" || source.Cost == nil {
		t.Fatal("public projection mutated private audit data")
	}
	source.Payer = "user_owned"
	public = PublicSettlement(source)
	if public.Cost == nil || public.Cost.Channel != "" || public.Cost.ActualMicros == nil || *public.Cost.ActualMicros != 100 {
		t.Fatalf("own reference cost projection: %+v", public.Cost)
	}
	*public.Cost.ActualMicros = 999
	if *source.Cost.ActualMicros != 100 {
		t.Fatal("personal cost amount aliased")
	}
}

func TestPublicSettlementAllowsOnlyClosedReviewCodes(t *testing.T) {
	secret := "provider failure at https://secret-upstream.example/path?api_key=private-secret"
	source := &Settlement{Payer: "site", ReviewReason: secret, Result: &Result{Reasons: []string{secret, "missing_metric:private-model", "execution_outcome_unknown"}}}
	public := PublicSettlement(source)
	raw, err := json.Marshal(public)
	if err != nil || strings.Contains(string(raw), "secret") || strings.Contains(string(raw), "https://") || public.ReviewReason != "billing_review_required" || public.Result.Reasons[0] != "billing_review_required" || public.Result.Reasons[2] != "execution_outcome_unknown" {
		t.Fatalf("private diagnostic leaked: %s err=%v", raw, err)
	}
	if source.ReviewReason != secret || source.Result.Reasons[0] != secret {
		t.Fatal("public projection overwrote private audit error")
	}
	for _, code := range []string{"exceeds_authorization", "interrupted_after_dispatch", "wallet_action_pending", "final_usage_missing", "execution_outcome_unknown", "usage_missing"} {
		public = PublicSettlement(&Settlement{ReviewReason: code, Result: &Result{Reasons: []string{code}}})
		if public.ReviewReason != code || public.Result.Reasons[0] != code {
			t.Fatalf("closed code lost: %s", code)
		}
	}
}
