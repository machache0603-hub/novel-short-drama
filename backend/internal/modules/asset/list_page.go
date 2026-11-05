package asset

import (
	"strconv"

	"backend/internal/pkg/errs"
)

type assetPageDTO struct {
	Items []AssetDTO `json:"items"`
	Total int        `json:"total"`
	Next  string     `json:"next"`
}

func assetPageLimit(raw string) (int, error) {
	if raw == "" {
		return 0, nil
	}
	limit, err := strconv.Atoi(raw)
	if err != nil || limit < 1 || limit > 80 {
		return 0, errs.InvalidParam(70012, "每批资产数量须为 1～80")
	}
	return limit, nil
}

// Keep the existing unpaged response for asset management and older clients.
// Pages reuse owner-scoped filtering and stable ordering; no file contents are read.
func assetPage(items []AssetDTO, after string, limit int) (assetPageDTO, error) {
	start := 0
	if after != "" {
		start = -1
		for i := range items {
			if items[i].ID == after {
				start = i + 1
				break
			}
		}
		if start < 0 {
			return assetPageDTO{}, errs.InvalidParam(70012, "资产列表已更新，请重新加载")
		}
	}
	end := min(start+limit, len(items))
	page := assetPageDTO{Items: items[start:end], Total: len(items)}
	if end < len(items) {
		page.Next = items[end-1].ID
	}
	return page, nil
}
