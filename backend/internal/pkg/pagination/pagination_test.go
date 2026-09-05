package pagination

import (
	"net/http/httptest"
	"testing"
)

func TestParse(t *testing.T) {
	p := Parse(httptest.NewRequest("GET", "/?page=2&pageSize=500", nil))
	if p.Page != 2 || p.PageSize != 100 || p.Offset() != 100 {
		t.Fatalf("分页参数异常: %+v", p)
	}
	p = Parse(httptest.NewRequest("GET", "/?page=x&pageSize=0", nil))
	if p.Page != 1 || p.PageSize != 20 {
		t.Fatalf("默认分页参数异常: %+v", p)
	}
}
