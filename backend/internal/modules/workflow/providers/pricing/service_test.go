package pricing

import (
	"backend/internal/pkg/meter"
	"testing"
)

func TestPerSecondTariffUsesRequestedDuration(t *testing.T) {
	p := Price{Mode: "per_second", UnitPrice: "0.38"}
	if err := p.Validate("per_second"); err != nil {
		t.Fatal(err)
	}
	u := p.Receipt(meter.Usage{TaskID: "v", Status: "queued", DurationSec: 15})
	if u.EstimatedCost != "5.700000" || u.ActualCost != "" || u.Settled {
		t.Fatal(u)
	}
	u = p.Receipt(meter.Usage{TaskID: "v", Status: "succeeded", DurationSec: 15})
	if u.ActualCost != "5.700000" || !u.Settled || u.CostSource != "configured_price" {
		t.Fatal(u)
	}
	u = p.Receipt(meter.Usage{Status: "succeeded"})
	if u.Settled || u.ActualCost != "" {
		t.Fatal("missing duration was charged", u)
	}
	u = p.Receipt(meter.Usage{Status: "failed", DurationSec: 15})
	if u.ActualCost != "0" || !u.Settled {
		t.Fatal(u)
	}
	precise := Price{Mode: "per_second", UnitPrice: "0.123457"}.Receipt(meter.Usage{Status: "succeeded", DurationSec: 30})
	if precise.ActualCost != "3.703710" {
		t.Fatal(precise)
	}
	if p.Validate("per_request") == nil {
		t.Fatal("changed billing unit")
	}
}

func TestResolutionTariffAndRefund(t *testing.T) {
	p := Price{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.09", "720p": "0.2"}}
	if err := p.Validate("per_second"); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ resolution, cost string }{{"480p", "1.350000"}, {"720p", "3.000000"}} {
		u := p.Receipt(meter.Usage{TaskID: "v", Status: "queued", DurationSec: 15, Resolution: tc.resolution})
		if u.EstimatedCost != tc.cost || u.Settled {
			t.Fatal(u)
		}
		u = p.Receipt(meter.Usage{TaskID: "v", Status: "succeeded", DurationSec: 15, Resolution: tc.resolution})
		if u.ActualCost != tc.cost || !u.Settled || u.UnitPrice != p.ResolutionPrices[tc.resolution] {
			t.Fatal(u)
		}
		var copied meter.Usage
		copied.CopyPricing(u)
		if copied.Resolution != tc.resolution || copied.UnitPrice != u.UnitPrice {
			t.Fatal(copied)
		}
	}
	for _, resolution := range []string{"", "1080p"} {
		u := p.Receipt(meter.Usage{Status: "succeeded", DurationSec: 15, Resolution: resolution})
		if u.Settled || u.ActualCost != "" {
			t.Fatal("缺失档位被错误计费", u)
		}
	}
	u := p.Receipt(meter.Usage{Status: "failed", DurationSec: 15, Resolution: "720p"})
	if !u.Settled || u.ActualCost != "0" {
		t.Fatal(u)
	}
	p.ResolutionPrices["480p"] = "-1"
	if p.Validate("per_second") == nil {
		t.Fatal("接受负价格")
	}
	p.Mode = "per_request"
	if p.Validate("per_request") == nil {
		t.Fatal("按次计费不应使用分辨率秒价")
	}
}
