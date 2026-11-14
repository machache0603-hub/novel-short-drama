package app

import (
	"backend/internal/modules/workflow/internal/task/contract"
	"slices"
)

// Publish only parameters accepted by every eligible fallback for this model.
func intersectImageCapabilities(a, b *contract.ImageCapabilitiesDTO) *contract.ImageCapabilitiesDTO {
	if a == nil {
		copy := *b
		if b.ReferenceLimits != nil {
			bounds := *b.ReferenceLimits
			copy.ReferenceLimits = &bounds
		}
		copy.Resolutions = slices.Clone(b.Resolutions)
		copy.AspectRatios = slices.Clone(b.AspectRatios)
		copy.Qualities = slices.Clone(b.Qualities)
		if b.AspectRatiosByResolution != nil {
			copy.AspectRatiosByResolution = make(map[string][]string)
			for resolution, ratios := range b.AspectRatiosByResolution {
				copy.AspectRatiosByResolution[resolution] = slices.Clone(ratios)
			}
		}
		return &copy
	}
	intersection := func(left, right []string) []string {
		out := []string{}
		for _, value := range left {
			if slices.Contains(right, value) {
				out = append(out, value)
			}
		}
		return out
	}
	resolutions := intersection(a.Resolutions, b.Resolutions)
	if a.AspectRatiosByResolution != nil || b.AspectRatiosByResolution != nil {
		combinations := make(map[string][]string)
		for _, resolution := range resolutions {
			left, ok := a.AspectRatiosByResolution[resolution]
			if !ok {
				left = a.AspectRatios
			}
			right, ok := b.AspectRatiosByResolution[resolution]
			if !ok {
				right = b.AspectRatios
			}
			combinations[resolution] = intersection(intersection(left, right), intersection(a.AspectRatios, b.AspectRatios))
		}
		a.AspectRatiosByResolution = combinations
	}
	a.Resolutions = resolutions
	a.AspectRatios = intersection(a.AspectRatios, b.AspectRatios)
	a.Qualities = intersection(a.Qualities, b.Qualities)
	a.MaxReferences = min(a.MaxReferences, b.MaxReferences)
	if b.ReferenceLimits != nil {
		if a.ReferenceLimits == nil {
			bounds := *b.ReferenceLimits
			a.ReferenceLimits = &bounds
		} else {
			a.ReferenceLimits.MaxImageBytes = min(a.ReferenceLimits.MaxImageBytes, b.ReferenceLimits.MaxImageBytes)
			a.ReferenceLimits.MaxTotalBytes = min(a.ReferenceLimits.MaxTotalBytes, b.ReferenceLimits.MaxTotalBytes)
		}
		a.ReferenceLimits.MaxReferences = a.MaxReferences
	}
	if !slices.Contains(a.Resolutions, a.DefaultResolution) {
		a.DefaultResolution = ""
		if len(a.Resolutions) > 0 {
			a.DefaultResolution = a.Resolutions[0]
		}
	}
	if !slices.Contains(a.Qualities, a.DefaultQuality) {
		a.DefaultQuality = ""
	}
	return a
}
