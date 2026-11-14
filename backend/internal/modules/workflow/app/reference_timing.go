package app

import "backend/internal/modules/workflow/domain"

func browserReferenceTimingsMatch(j domain.BrowserVideoJob, p *domain.BrowserVideoPreparation) bool {
	if p == nil {
		return true
	}
	for _, timing := range p.ReferenceTimings {
		if timing.ReferenceIndex >= len(j.References) {
			return false
		}
		ref := j.References[timing.ReferenceIndex]
		if ref.AssetID != timing.AssetID || ref.SHA256 == "" || ref.SHA256 != timing.SHA256 || timing.Bytes > browserReferenceImageBytes {
			return false
		}
	}
	return true
}

func mergeBrowserPreparation(before, after *domain.BrowserVideoPreparation) *domain.BrowserVideoPreparation {
	if after == nil && (before == nil || len(before.ReferenceTimings) == 0) {
		return nil
	}
	out := &domain.BrowserVideoPreparation{}
	if after != nil {
		*out = *after
	}
	var previous []domain.ReferenceTiming
	if before != nil {
		previous = before.ReferenceTimings
	}
	out.ReferenceTimings = domain.MergeReferenceTimings(previous, out.ReferenceTimings)
	return out
}
