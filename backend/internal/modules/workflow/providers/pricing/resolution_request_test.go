package pricing

import (
	"backend/internal/pkg/meter"
	"testing"
)

func TestPerRequestResolutionPriceRequiresActualResolution(t *testing.T) {
	p := Price{Mode: "per_request", ResolutionPrices: map[string]string{"480p": "4", "720p": "6"}}
	if err := p.Validate("per_request"); err != nil {
		t.Fatal(err)
	}
	u := p.Receipt(meter.Usage{Status: "succeeded", Resolution: "480p", DurationSec: 30})
	if !u.Settled || u.ActualCost != "4" {
		t.Fatal(u)
	}
	unknown := p.Receipt(meter.Usage{Status: "succeeded", DurationSec: 30})
	if unknown.Settled || unknown.ActualCost != "" {
		t.Fatal("missing resolution was settled", unknown)
	}
	failed := p.Receipt(meter.Usage{Status: "failed"})
	if !failed.Settled || failed.ActualCost != "0" {
		t.Fatal(failed)
	}
}
