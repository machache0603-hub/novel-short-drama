// Package pagination 统一解析列表接口的 page / pageSize 参数。
package pagination

import (
	"net/http"
	"strconv"
)

type Params struct {
	Page     int
	PageSize int
}

func Parse(r *http.Request) Params {
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	size, _ := strconv.Atoi(r.URL.Query().Get("pageSize"))
	if page < 1 {
		page = 1
	}
	if size < 1 {
		size = 20
	}
	if size > 100 {
		size = 100
	}
	return Params{Page: page, PageSize: size}
}

func (p Params) Offset() int { return (p.Page - 1) * p.PageSize }
