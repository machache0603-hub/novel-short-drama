package contract

import "slices"

// CatalogVideoModel is a credential-free, validated upstream model snapshot.
// An entry with Error set is listed for diagnosis but must not be executed.
type CatalogVideoModel struct {
	Model            string            `json:"model"`
	Modes            []VideoModeDTO    `json:"modes"`
	PromptMax        int               `json:"promptMax,omitempty"`
	Error            string            `json:"error,omitempty"`
	PricingMode      string            `json:"pricingMode"`
	UnitPrice        string            `json:"unitPrice,omitempty"`
	ResolutionPrices map[string]string `json:"resolutionPrices,omitempty"`
}

// CloneCatalogVideoModel keeps registry snapshots independent of callers.
func CloneCatalogVideoModel(v CatalogVideoModel) CatalogVideoModel {
	v.Modes = slices.Clone(v.Modes)
	for i := range v.Modes {
		v.Modes[i].DurationOptions = slices.Clone(v.Modes[i].DurationOptions)
		v.Modes[i].CameraMovements = slices.Clone(v.Modes[i].CameraMovements)
		v.Modes[i].AspectRatios = slices.Clone(v.Modes[i].AspectRatios)
		v.Modes[i].Resolutions = slices.Clone(v.Modes[i].Resolutions)
	}
	if v.ResolutionPrices != nil {
		prices := make(map[string]string, len(v.ResolutionPrices))
		for k, price := range v.ResolutionPrices {
			prices[k] = price
		}
		v.ResolutionPrices = prices
	}
	return v
}
