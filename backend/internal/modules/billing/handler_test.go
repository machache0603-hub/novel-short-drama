package billing

import (
	"backend/internal/pkg/ctxutil"
	"backend/internal/pkg/rating"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func callHandler(mux *http.ServeMux, ctx context.Context, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body)).WithContext(ctx)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, req)
	return w
}
func TestHTTPAuthorizationOwnershipReadOnlyAndPreview(t *testing.T) {
	s, _ := ledgerService(t)
	v := pricedInventory(t, s)
	mux := http.NewServeMux()
	handler{s: s}.register(mux)
	none := context.Background()
	user := ctxutil.WithCurrentUser(none, ctxutil.User{ID: 1, Role: "user"})
	adminCtx := ctxutil.WithCurrentUser(none, ctxutil.User{ID: 2, Role: "admin"})
	readonly := ctxutil.WithReadOnly(adminCtx, true)
	for _, tc := range []struct {
		ctx                context.Context
		method, path, body string
		want               int
	}{{none, "GET", "/api/admin/billing/prices", "", 401}, {user, "GET", "/api/admin/billing/prices", "", 403}, {readonly, "PUT", "/api/admin/billing/prices/route-text:model", `{}`, 403}, {readonly, "POST", "/api/billing/preview", `{}`, 403}, {user, "POST", "/api/billing/preview", string(encode(rating.Evaluation{Version: v})), 403}, {adminCtx, "PUT", "/api/admin/billing/prices/route-text:model", `{"unexpected":true}`, 400}, {adminCtx, "GET", "/api/admin/billing/prices", "", 200}} {
		r := callHandler(mux, tc.ctx, tc.method, tc.path, tc.body)
		if r.Code != tc.want {
			t.Fatal(tc.method, tc.path, r.Code, r.Body.String())
		}
	}
	v.Scope = "personal_reference"
	response := callHandler(mux, user, "POST", "/api/billing/preview", string(encode(rating.Evaluation{Version: v, Quantities: map[string]int64{rating.InvocationCount: 1}})))
	if response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
}
func TestHTTPSettlementPagingAndPrivateCostProjection(t *testing.T) {
	s, _ := ledgerService(t)
	ctx := context.Background()
	for _, id := range []string{"a", "b", "c"} {
		b := testSettlement(t, testVersion(t, "per_request"), id)
		b.Cost = &rating.Cost{Status: "estimated", Channel: "private-provider-id"}
		if _, e := s.Begin(ctx, 1, id, "任务"+id, b); e != nil {
			t.Fatal(e)
		}
	}
	mux := http.NewServeMux()
	handler{s: s}.register(mux)
	user := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 1, Role: "user"})
	other := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 99, Role: "user"})
	adminCtx := ctxutil.WithCurrentUser(ctx, ctxutil.User{ID: 2, Role: "admin"})
	response := callHandler(mux, user, "GET", "/api/billing/settlements?page=2&pageSize=2", "")
	var envelope struct {
		Data RecordListDTO `json:"data"`
	}
	if e := json.Unmarshal(response.Body.Bytes(), &envelope); e != nil || response.Code != 200 || len(envelope.Data.List) != 1 || envelope.Data.Total != 3 {
		t.Fatal(response.Body.String(), e)
	}
	if strings.Contains(response.Body.String(), "private-provider-id") {
		t.Fatal("platform cost leaked", response.Body.String())
	}
	response = callHandler(mux, other, "GET", "/api/billing/settlements", "")
	_ = json.Unmarshal(response.Body.Bytes(), &envelope)
	if envelope.Data.Total != 0 {
		t.Fatal("other user records leaked", response.Body.String())
	}
	response = callHandler(mux, adminCtx, "GET", "/api/admin/billing/settlements?q=%E4%BB%BB%E5%8A%A1a&pageSize=1", "")
	_ = json.Unmarshal(response.Body.Bytes(), &envelope)
	if envelope.Data.Total != 1 || len(envelope.Data.List) != 1 || !strings.Contains(response.Body.String(), "private-provider-id") {
		t.Fatal(response.Body.String())
	}
}

func TestBatchBillingRecordsAreOwnedAndDoNotWrite(t *testing.T) {
	s, _ := ledgerService(t)
	ctx := context.Background()
	for _, id := range []string{"one", "two"} {
		b := testSettlement(t, testVersion(t, "per_request"), id)
		if _, e := s.Begin(ctx, 1, id, "批量读取", b); e != nil {
			t.Fatal(e)
		}
	}
	before, e := s.repo.list(ctx, "record:")
	if e != nil {
		t.Fatal(e)
	}
	rows, e := s.RecordsByID(ctx, 1, []string{"one", "two", "missing", "one"})
	if e != nil || len(rows) != 2 || len(rows["one"].FundingIDs) != 1 {
		t.Fatal(rows, e)
	}
	other, e := s.RecordsByID(ctx, 2, []string{"one", "two"})
	if e != nil || len(other) != 0 {
		t.Fatal(other, e)
	}
	after, e := s.repo.list(ctx, "record:")
	if e != nil || rating.Fingerprint(before) != rating.Fingerprint(after) {
		t.Fatal("read mutated record", e)
	}
}
