package pricing

import (
	"bytes"
	"encoding/json"
	"math/big"
	"slices"
)

// Only complete, one-rate-per-resolution video rules can be represented by
// Price. Duration tiers, input-video surcharges and unknown predicates are
// deliberately unavailable rather than flattened or replaced with model_price.
func publicVideoAPIPrice(raw json.RawMessage, multiplier *big.Rat) (Price, bool) {
	var video struct {
		ImagesMax   int             `json:"images_max"`
		VideosMax   int             `json:"videos_max"`
		AudiosMax   int             `json:"audios_max"`
		SecondsMin  int             `json:"seconds_min"`
		SecondsMax  int             `json:"seconds_max"`
		Sizes       []string        `json:"sizes"`
		Ratios      []string        `json:"ratios"`
		Resolutions json.RawMessage `json:"resolutions"`
		Pricing     struct {
			Unit  string `json:"unit"`
			Rules []struct {
				Size       string      `json:"size"`
				Price      json.Number `json:"price"`
				SecondsMax *int        `json:"seconds_max"`
			} `json:"rules"`
		} `json:"pricing"`
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&video) != nil || !validPublicResolutions(video.Sizes) ||
		video.SecondsMin <= 0 || video.SecondsMax < video.SecondsMin ||
		len(video.Pricing.Rules) != len(video.Sizes) {
		return Price{}, false
	}
	mode := ""
	switch video.Pricing.Unit {
	case "per_call":
		mode = "per_request"
	case "per_second":
		mode = "per_second"
	default:
		return Price{}, false
	}
	price := Price{Mode: mode, ResolutionPrices: make(map[string]string)}
	for _, rule := range video.Pricing.Rules {
		if !slices.Contains(video.Sizes, rule.Size) || price.ResolutionPrices[rule.Size] != "" ||
			(rule.SecondsMax != nil && *rule.SecondsMax < video.SecondsMax) {
			return Price{}, false
		}
		value, ok := publicDecimal(rule.Price)
		if !ok {
			return Price{}, false
		}
		price.ResolutionPrices[rule.Size] = publicMoney(value, multiplier)
	}
	price.UnitPrice = price.ResolutionPrices[video.Sizes[0]]
	return price, price.Validate(mode) == nil
}
