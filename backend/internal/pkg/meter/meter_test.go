package meter

import (
	"context"
	"encoding/json"
	"testing"
)

func TestProviderBillingNotDownloadToken(t *testing.T) {
	var body struct {
		Billing Billing    `json:"billing"`
		Usage   TokenUsage `json:"usage"`
		Result  struct {
			Token string `json:"token"`
		} `json:"result"`
	}
	if err := json.Unmarshal([]byte(`{"billing":{"status":"not_billed","customer_cost":0.04},"result":{"token":"secret-signature"}}`), &body); err != nil {
		t.Fatal(err)
	}
	var got Usage
	ctx := WithObserver(context.Background(), func(u Usage) error { got = u; return nil })
	_ = Report(ctx, "task", "queued", body.Billing, body.Usage)
	if got.Settled || got.ActualCost != "" || got.Tokens != nil {
		t.Fatal(got)
	}
	body.Billing.Status = "settled"
	_ = Report(ctx, "task", "succeeded", body.Billing, body.Usage)
	if !got.Settled || got.ActualCost != "0.04" {
		t.Fatal(got)
	}
	_ = Report(ctx, "task", "failed", Billing{Status: "not_billed"}, TokenUsage{})
	if !got.Settled || got.ActualCost != "0" {
		t.Fatal(got)
	}
}

func TestTokenBreakdownAliases(t *testing.T) {
	for _, raw := range []string{`{"input_tokens":12,"output_tokens":3}`, `{"prompt_tokens":12,"completion_tokens":3}`} {
		var usage TokenUsage
		if err := json.Unmarshal([]byte(raw), &usage); err != nil {
			t.Fatal(err)
		}
		in, out := usage.Counts()
		if in == nil || out == nil || *in != 12 || *out != 3 {
			t.Fatal(usage)
		}
	}
}
