package app

// 首次添加账号时采用 2026-10-13 模型广场 default 分组标准人民币价。
// 只初始化缺失的本站价格；管理员修改后不随上游价格更新而覆盖。
func miaowuDocumentPrice(model string) modelPrice {
	switch model {
	case "dola-seedance-2.0-fast", "dola-seedance-2.5":
		return modelPrice{Mode: "per_request", UnitPrice: "0.875"}
	case "seedance-2.5-deal", "seedance-2.5-pro":
		return modelPrice{Mode: "per_request", UnitPrice: "8"}
	case "jimeng-seedance-2.5":
		return modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.625", "720p": "0.75"}}
	case "seedance-2.0":
		return modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"720p": "0.2", "1080p": "0.3"}}
	case "seedance-2.0-fast":
		return modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.2", "720p": "0.4"}}
	case "seedance-2.0-mini":
		return modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.09", "720p": "0.2"}}
	case "seedance-2.5":
		return modelPrice{Mode: "per_second", ResolutionPrices: map[string]string{"480p": "0.63", "720p": "1.51"}}
	}
	return modelPrice{}
}
