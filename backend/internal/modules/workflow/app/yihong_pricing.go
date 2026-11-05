package app

// Initial site tariffs from the user-supplied 2026-10-11 YiHong documentation,
// plus mini-super from the official live default-group catalog on 2026-10-28.
// Administrators can change them independently; existing prices are never overwritten.
func yihongDocumentPrice(model string) modelPrice {
	if model == "seedance2.5 super" {
		return modelPrice{Mode: "per_second", UnitPrice: "0.38"}
	}
	price := map[string]string{
		"seedance-2.5-Muse": "7.00", "seedance-2.0-mini-Muse": "1.20", "seedance2.5 cheap": "0.80",
		"seedance2.0 pro": "3.30", "seedance2.0-OvO": "3.00", "seedance-2.0-mini-deal": "0.65",
		"seedance2.0 fast max": "3.00", "seedance2.5 max": "3.00", "seedance-2.5-max": "4.00",
		"seedance-2.0-mini-super": "0.60",
	}[model]
	return modelPrice{Mode: "per_request", UnitPrice: price}
}
