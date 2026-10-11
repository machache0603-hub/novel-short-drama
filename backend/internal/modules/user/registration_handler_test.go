package user

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestInviteOnlyEndpointRemoved(t *testing.T) {
	svc := newTestService(t)
	mux := http.NewServeMux()
	(&Module{svc: svc, h: &handler{svc: svc}}).RegisterRoutes(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("POST", "/api/users/register/invite", strings.NewReader(`{"phone":"13800001234","password":"Writer123","inviteCode":"anything"}`)))
	if rec.Code != 404 {
		t.Fatal("invite-only signup must not be accessible")
	}
}

func TestOptionalReferralRequiresVerificationAndPersists(t *testing.T) {
	svc := newTestService(t)
	ctx := context.Background()
	inviter, err := svc.createUser(ctx, "email", "inviter@example.com", "", "user")
	if err != nil {
		t.Fatal(err)
	}
	req := RegisterReq{Account: "new@example.com", Password: "Writer123", InviteCode: referralCode(inviter.ID)}
	req.Code = "123456"
	if _, err = svc.Register(ctx, req); err == nil {
		t.Fatal("referral bypassed verification")
	}
	code, err := svc.SendCode(ctx, SendCodeReq{Target: req.Account, Scene: "register"})
	if err != nil {
		t.Fatal(err)
	}
	req.Code = code.DevCode
	req.InviteCode = "bad-code"
	if _, err = svc.Register(ctx, req); err == nil {
		t.Fatal("invalid referral accepted")
	}
	req.InviteCode = referralCode(inviter.ID)
	resp, err := svc.Register(ctx, req)
	if err != nil {
		t.Fatal(err)
	}
	u, err := svc.repo.UserByID(ctx, resp.User.ID)
	if err != nil || u.InvitedBy != inviter.ID {
		t.Fatal("inviter not saved with user")
	}
	fs := svc.repo.(*fsRepository)
	reopened, err := newFSRepository(strings.TrimSuffix(fs.path, "/users.json"))
	if err != nil {
		t.Fatal(err)
	}
	u, err = reopened.UserByID(ctx, u.ID)
	if err != nil || u.InvitedBy != inviter.ID {
		t.Fatal("inviter lost after reload")
	}
	req.Account = "organic@example.com"
	req.InviteCode = ""
	code, err = svc.SendCode(ctx, SendCodeReq{Target: req.Account, Scene: "register"})
	if err != nil {
		t.Fatal(err)
	}
	req.Code = code.DevCode
	resp, err = svc.Register(ctx, req)
	if err != nil {
		t.Fatal(err)
	}
	u, _ = svc.repo.UserByID(ctx, resp.User.ID)
	if u.InvitedBy != 0 {
		t.Fatal("optional code must remain optional")
	}
}
