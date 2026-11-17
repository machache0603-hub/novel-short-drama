package rating

import "testing"

func TestLegacyMicrosPreservesOldCeilingAndScientificNotation(t *testing.T) {
	for raw, want := range map[string]int64{"0": 0, "1e-8": 1, "1.23456701": 1234568, "1.000000001": 1000001, "1E+2": 100000000, "9e9": MaxMoney, "0e-999": 0, "1e-999": 1} {
		got, err := LegacyMicros(raw)
		if err != nil || got != want {
			t.Errorf("%q: got=%d err=%v want=%d", raw, got, err, want)
		}
	}
	for _, raw := range []string{"", " 1", "1 ", "-1", "+1", "1/2", ".1", "1.", "1e", "e1", "1e1e1", "1e9999", "1e+", "1e10", "9000000000.000000001"} {
		if _, err := LegacyMicros(raw); err == nil {
			t.Errorf("invalid legacy amount accepted: %q", raw)
		}
	}
}
