package image

import "testing"

func TestReferenceSizeBoundaries(t *testing.T) {
	// Shared backing storage keeps the boundary tests small while representing the actual byte lengths.
	data := make([]byte, 50<<20)
	for _, tc := range []struct {
		name   string
		sizes  []int
		reject bool
	}{
		{"large allowed", []int{(50 << 20) - 1}, false},
		{"single boundary", []int{50 << 20}, true},
		{"total below", []int{40 << 20, (40 << 20) - 1}, false},
		{"total boundary", []int{40 << 20, 40 << 20}, true},
		{"total above", []int{45 << 20, 40 << 20}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			refs := []ReferenceDTO{}
			for _, size := range tc.sizes {
				refs = append(refs, ReferenceDTO{Data: data[:size]})
			}
			if (ValidateReferenceSizes(refs) != nil) != tc.reject {
				t.Fatal(tc)
			}
		})
	}
}
